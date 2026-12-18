import { CHEEK_WIDTH, LEFT_EDGE, RIGHT_EDGE, createKeyboard, length } from './keyboard';
import { createRig } from './rig';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { planHands, sampleHands } from './plan';
import { KEYBOARD_HEIGHT_RATIO, PIANO_BOTTOM_RATIO, type MidiNote } from '../types/piano';

// Full 88-key flush-bottom framing:
// - Bottom 24%: 88 piano keys flush with bottom edge (no frame/border)
// - 24%..42%: transparent headroom so fingers reaching over black keys never clip
const STAGE_RATIO = 0.42;
const VIEW_TILT = 0;

export async function createStage(canvas: HTMLCanvasElement) {
  const asset = await new GLTFLoader().loadAsync('/pianist.glb');
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance'
  });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;

  const scene = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  pmrem.dispose();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.34;

  const rig = createRig(scene, asset.scene);
  const keyboard = createKeyboard(scene);

  const camZ = 28;
  const leftWorld = LEFT_EDGE - CHEEK_WIDTH;
  const rightWorld = RIGHT_EDGE + CHEEK_WIDTH;
  const bottomWorld = -length * (PIANO_BOTTOM_RATIO / KEYBOARD_HEIGHT_RATIO);
  const topWorld = length * ((STAGE_RATIO - PIANO_BOTTOM_RATIO) / KEYBOARD_HEIGHT_RATIO);
  const worldHeight = topWorld - bottomWorld;
  const camera = new T.OrthographicCamera(leftWorld, rightWorld, topWorld, bottomWorld, 0.1, 75);
  camera.position.set(0, -VIEW_TILT * camZ, camZ);

  const bedCenter = (LEFT_EDGE + RIGHT_EDGE) / 2;

  // Concert stage multi-point lighting:
  // 1. Controlled cool overhead + warm wood/keybed ground bounce
  const sky = new T.HemisphereLight(0xe4ecff, 0x4e3242, 0.48);

  // 2. Warm raking key spotlight covering all 88 keys & forearms
  const sun = new T.DirectionalLight(0xffeedb, 2.2);
  sun.position.set(bedCenter - 12, 5, 15);
  sun.shadow.radius = 2.6;
  sun.shadow.intensity = 0.72;
  sun.target.position.set(bedCenter, 2.5, 0);
  scene.add(sun.target);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -32,
    right: 32,
    bottom: -14,
    top: 14,
    near: 0.1,
    far: 55
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(4096, 1024);
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00025;

  // 3. Cool back-rim light sculpting knuckles, fingernails, forearms & piano lacquer
  const rim = new T.DirectionalLight(0x9bc4ff, 1.18);
  rim.position.set(bedCenter, 18, 4);
  rim.target.position.set(bedCenter, 2, 0);
  scene.add(rim.target);

  // 4. Subtle warm bounce off the ivory keys onto the undersides of the fingers
  const bounce = new T.DirectionalLight(0xffcfb8, 0.28);
  bounce.position.set(bedCenter + 12, -8, 6);
  bounce.target.position.set(bedCenter, 2, 1);
  scene.add(bounce.target);

  scene.add(sky, sun, rim, bounce);

  let plan: ReturnType<typeof planHands> = [[], []];
  let width = 0,
    height = 0;
  return {
    prepare(notes: MidiNote[]) {
      plan = planHands(notes);
      keyboard.prepare(notes);
    },
    render(t: number, w: number, h: number, pressed: Set<number>, showHands: boolean) {
      if (w !== width || h !== height) {
        width = w;
        height = h;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(w, Math.round(h * STAGE_RATIO), false);
        camera.top = topWorld;
        camera.bottom = bottomWorld;
        camera.updateProjectionMatrix();
        // Oblique Z->Y shear keeps all 88 keys linearly aligned with falling
        // notes in X while tilting the viewing angle for strong 3D depth.
        camera.projectionMatrix.elements[9] = (2 * VIEW_TILT) / worldHeight;
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      }
      keyboard.update(showHands ? t : -Infinity, pressed);
      rig.visible(showHands);
      if (!showHands) {
        renderer.render(scene, camera);
        return;
      }
      rig.pose(sampleHands(plan, t), keyboard);
      renderer.render(scene, camera);
    },
    dispose() {
      rig.dispose();
      keyboard.dispose();
      sun.shadow.dispose();
      envTarget.dispose();
      renderer.dispose();
    }
  };
}
