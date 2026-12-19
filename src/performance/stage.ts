import { CHEEK_WIDTH, LEFT_EDGE, RIGHT_EDGE, createKeyboard, length } from './keyboard';
import { createRig } from './rig';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { planHands, sampleHands } from './plan';
import { applyEdit, type Pair } from './feedback';
import { KEYBOARD_HEIGHT_RATIO, PIANO_BOTTOM_RATIO, type MidiNote } from '../types/piano';

// Full 88-key flush-bottom framing with a true overhead PerspectiveCamera:
// - Bottom 24%: 88 piano keys flush with bottom edge (z=0 aligns 100% linearly with 2D notes)
// - 24%..42%: transparent headroom so fingers reaching over black keys never clip
// - True perspective from directly above middle C reveals the inner side faces of
//   left/right black keys while keeping center black keys viewed straight down.
const STAGE_RATIO = 0.42;
const CAM_HEIGHT = 34;

export async function createStage(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance'
  });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;

  const scene = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.03);
  pmrem.dispose();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.48;

  // Build the 88-key 3D keyboard immediately so first paint never waits for pianist.glb.
  const keyboard = createKeyboard(scene);
  let rig: ReturnType<typeof createRig> | null = null;
  let disposed = false;
  new GLTFLoader()
    .loadAsync('/pianist.glb')
    .then((asset) => {
      if (disposed) return;
      rig = createRig(scene, asset.scene);
    })
    .catch((err) => {
      console.warn('Hand model unavailable; 3D keyboard remains active', err);
    });

  const leftWorld = LEFT_EDGE - CHEEK_WIDTH;
  const rightWorld = RIGHT_EDGE + CHEEK_WIDTH;
  const bedCenter = (LEFT_EDGE + RIGHT_EDGE) / 2; // 17 (middle of 88-key bed)
  const camY = length * 0.5;
  const bottomWorld = -length * (PIANO_BOTTOM_RATIO / KEYBOARD_HEIGHT_RATIO);
  const topWorld = length * ((STAGE_RATIO - PIANO_BOTTOM_RATIO) / KEYBOARD_HEIGHT_RATIO);

  // Overhead PerspectiveCamera centered above the keyboard with an off-axis
  // frustum so z = 0 maps pixel-for-pixel to the 88-key 2D falling notes.
  const near = 0.5;
  const far = 120;
  const camera = new T.PerspectiveCamera(45, 16 / 9, near, far);
  camera.position.set(bedCenter, camY, CAM_HEIGHT);
  camera.lookAt(bedCenter, camY, 0);

  const updateCameraFrustum = () => {
    const s = near / CAM_HEIGHT;
    camera.projectionMatrix.makePerspective(
      (leftWorld - bedCenter) * s,
      (rightWorld - bedCenter) * s,
      (topWorld - camY) * s,
      (bottomWorld - camY) * s,
      near,
      far
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  };
  updateCameraFrustum();

  // Concert stage multi-point lighting:
  // 1. Controlled cool overhead + warm keybed ground bounce
  const sky = new T.HemisphereLight(0xe8efff, 0x4e3242, 0.44);

  // 2. Warm raking key spotlight covering all 88 keys & hands
  const sun = new T.DirectionalLight(0xffeedb, 2.15);
  sun.position.set(bedCenter - 5, 6, 20);
  sun.shadow.radius = 2.2;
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
  sun.shadow.normalBias = 0.009;
  sun.shadow.bias = -0.00018;

  // 3. Cool back-rim light sculpting knuckles, fingernails & glossy ebony key bevels
  const rim = new T.DirectionalLight(0xa4caff, 1.25);
  rim.position.set(bedCenter, 18, 5);
  rim.target.position.set(bedCenter, 2, 0);
  scene.add(rim.target);

  // 4. Subtle magenta stage glow from the fluid edge reflecting onto key tops
  const stageGlow = new T.DirectionalLight(0xff5cb8, 0.42);
  stageGlow.position.set(bedCenter, length + 6, 3.5);
  stageGlow.target.position.set(bedCenter, length * 0.4, 0);
  scene.add(stageGlow.target);

  // 5. Subtle warm bounce off the ivory keys onto the undersides of the fingers
  const bounce = new T.DirectionalLight(0xffcfb8, 0.26);
  bounce.position.set(bedCenter + 12, -8, 6);
  bounce.target.position.set(bedCenter, 2, 1);
  scene.add(bounce.target);

  scene.add(sky, sun, rim, stageGlow, bounce);

  let plan: ReturnType<typeof planHands> = [[], []];
  let worker: Worker | undefined;
  let edits: { pair: Pair; t: number }[] = [];
  function prepareFeedback(notes: MidiNote[]) {
    worker?.terminate();
    worker = undefined;
    edits = [];
    if (!notes.length || typeof Worker === 'undefined') return;
    try {
      const job = new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' });
      worker = job;
      job.onmessage = ({ data }) => {
        if (disposed || worker !== job) return;
        if (data.done) {
          job.terminate();
          worker = undefined;
        } else edits.push(data);
      };
      job.onerror = () => {
        job.terminate();
        if (worker === job) worker = undefined;
        console.warn('Hand refinement unavailable. Using the initial fingering.');
      };
      // Vue may wrap individual MIDI events. Copy just the scalar fields.
      job.postMessage({
        plan,
        notes: notes.map(({ Key, TimeMs, DurationMs, Vel }) => ({ Key, TimeMs, DurationMs, Vel }))
      });
    } catch (err) {
      worker?.terminate();
      worker = undefined;
      console.warn('Could not start hand refinement', err);
    }
  }
  let width = 0,
    height = 0;
  return {
    prepare(notes: MidiNote[]) {
      plan = planHands(notes);
      keyboard.prepare(notes);
      prepareFeedback(notes);
    },
    hasUpdates() {
      return edits.length > 0;
    },
    render(
      t: number,
      w: number,
      h: number,
      pressed: Set<number>,
      showHands: boolean,
      playing: boolean
    ) {
      if (w !== width || h !== height) {
        width = w;
        height = h;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(w, Math.round(h * STAGE_RATIO), false);
        updateCameraFrustum();
      }
      // Do not replace the current gesture under a moving hand.
      // An edit near the playhead must not delay all future chords.
      if (edits.length)
        edits = edits.filter((edit) => {
          if (playing && showHands && Math.abs(edit.t - t) <= 650) return true;
          applyEdit(plan, edit.pair, edit.t);
          return false;
        });
      keyboard.update(showHands ? t : -Infinity, pressed);
      rig?.visible(showHands);
      if (!showHands || !rig) {
        renderer.render(scene, camera);
        return;
      }
      rig.pose(sampleHands(plan, t), keyboard);
      renderer.render(scene, camera);
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      rig?.dispose();
      keyboard.dispose();
      sun.shadow.dispose();
      envTarget.dispose();
      renderer.dispose();
    }
  };
}
