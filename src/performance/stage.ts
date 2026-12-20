import type { FluidFx } from './fluidFx';
import { CHEEK_WIDTH, LEFT_EDGE, RIGHT_EDGE, createKeyboard, length } from './keyboard';
import { createRig, loadSkin, type HandStyle } from './rig';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createStudio } from './studio';
import { planHands, sampleHands } from './plan';
import { applyEdit, type Pair } from './feedback';
import plannerWorkerUrl from './planner.worker?worker&url';
import {
  KEYBOARD_HEIGHT_RATIO,
  PIANO_BOTTOM_RATIO,
  MIN_MIDI_KEY,
  midiKeyToNote,
  type KeyboardRect,
  type MidiNote
} from '../types/piano';

// Full 88-key flush-bottom framing with a true overhead PerspectiveCamera:
// - Bottom 24%: 88 piano keys flush with bottom edge (z=0 aligns 100% linearly with 2D notes)
// - 24%..42%: transparent headroom so fingers reaching over black keys never clip
// - True perspective from directly above middle C reveals the inner side faces of
//   left/right black keys while keeping center black keys viewed straight down.
const STAGE_RATIO = 0.42;
const CAM_HEIGHT = 34;

export async function createStage(fx: FluidFx) {
  const { renderer } = fx;
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.82;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;

  const scene = new T.Scene();
  const studio = createStudio(scene, fx);

  // Build the 88-key 3D keyboard immediately so first paint never waits for pianist.glb.
  const keyboard = createKeyboard(scene, studio.shadeKey);
  let rig: ReturnType<typeof createRig> | null = null;
  let disposed = false;
  let modelChanged = false;
  let style: HandStyle = 'male';
  const skins = new Map<HandStyle, Awaited<ReturnType<typeof loadSkin>>>();
  const pending = new Set<HandStyle>();
  function setStyle(next: HandStyle) {
    style = next;
    if (!rig) return;
    const cached = skins.get(next);
    rig.setStyle(next, cached);
    modelChanged = true;
    if (cached || pending.has(next)) return;
    pending.add(next);
    loadSkin(next)
      .then((skin) => {
        if (disposed) return skin.dispose();
        skins.set(next, skin);
        if (style === next) {
          rig?.setStyle(next, skin);
          modelChanged = true;
        }
      })
      .catch((e) => console.warn('Skin textures unavailable', e))
      .finally(() => pending.delete(next));
  }
  // A manual note may finish fading after the last key-up event.
  let fading = false;
  const relief = fetch('/hands/relief.bin')
    .then(async (response) => {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!response.ok || bytes.length !== 320 * 430 * 4) throw new Error('Invalid hand relief');
      return bytes;
    })
    .catch((error) => {
      console.warn('Hand relief unavailable', error);
      return undefined;
    });
  Promise.all([new GLTFLoader().loadAsync('/pianist.glb'), relief])
    .then(([asset, field]) => {
      if (disposed) return;
      rig = createRig(scene, asset.scene, studio.shadeSkin, field);
      setStyle(style);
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

  let plan: ReturnType<typeof planHands> = [[], []];
  let worker: Worker | undefined;
  let workerBlobUrl: string | undefined;
  let edits: { pair: Pair; t: number }[] = [];
  function stopWorker() {
    worker?.terminate();
    worker = undefined;
    if (workerBlobUrl) {
      URL.revokeObjectURL(workerBlobUrl);
      workerBlobUrl = undefined;
    }
  }
  function prepareFeedback(notes: MidiNote[]) {
    stopWorker();
    edits = [];
    if (!notes.length || typeof Worker === 'undefined') return;
    try {
      const workerUrl = new URL(plannerWorkerUrl, window.location.href);
      // Browsers reject cross-origin Worker scripts (including 302 redirects
      // from /assets/* to Aliyun OSS). Loading via a same-origin module Blob
      // lets the ES import follow CORS redirects cleanly.
      workerBlobUrl = URL.createObjectURL(
        new Blob([`import ${JSON.stringify(workerUrl.href)};`], { type: 'text/javascript' })
      );
      const job = new Worker(workerBlobUrl, { type: 'module' });
      worker = job;
      job.onmessage = ({ data }) => {
        if (disposed || worker !== job) return;
        if (data.done) {
          stopWorker();
        } else edits.push(data);
      };
      job.onerror = () => {
        if (worker === job) stopWorker();
        else job.terminate();
        console.warn('Hand refinement unavailable. Using the initial fingering.');
      };
      // Vue may wrap individual MIDI events. Copy just the scalar fields.
      job.postMessage({
        plan,
        modelUrl: new URL('/pianist.glb', window.location.href).href,
        notes: notes.map(({ Key, TimeMs, DurationMs, Vel }) => ({ Key, TimeMs, DurationMs, Vel }))
      });
    } catch (err) {
      stopWorker();
      console.warn('Could not start hand refinement', err);
    }
  }
  // One padded cell per key, with both glyphs centred about the key's own axis.
  const canvas = document.createElement('canvas');
  const cell = 128;
  canvas.width = 11 * cell;
  canvas.height = 8 * cell;
  const labels = new T.CanvasTexture(canvas);
  let keys: KeyboardRect[] = [];
  function setLabels(next: KeyboardRect[]) {
    keys = next;
    if (!keys.length || !width) {
      studio.setLabels(null);
      return;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const font = cell / 3.5;
    ctx.font = '600 ' + font + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const key of keys) {
      if (!key.text) continue;
      const x = ((key.index % 11) + 0.5) * cell;
      const y = (Math.floor(key.index / 11) + 0.5) * cell;
      ctx.fillStyle = key.isBlack ? 'white' : '#323542';
      ctx.fillText(key.text, x, y - font * 0.725);
      ctx.fillText(
        key.isBlack ? '↑' : midiKeyToNote[key.index + MIN_MIDI_KEY][0],
        x,
        y + font * 0.725
      );
    }
    labels.needsUpdate = true;
    const span = 3.5 * Math.min(width * 0.0075, height * 0.016);
    studio.setLabels(
      labels,
      (span * (RIGHT_EDGE - LEFT_EDGE)) / width,
      (span * length) / (height * KEYBOARD_HEIGHT_RATIO)
    );
  }
  let width = 0,
    height = 0;
  return {
    setStyle,
    setLabels,
    prepare(notes: MidiNote[]) {
      plan = planHands(notes);
      keyboard.prepare(notes);
      prepareFeedback(notes);
    },
    present: studio.present,
    hasUpdates() {
      return fading || modelChanged || edits.length > 0;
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
        studio.resize(w, Math.round(h * STAGE_RATIO));
        setLabels(keys);
        updateCameraFrustum();
      }
      // Do not replace the current gesture under a moving hand.
      // An edit near the playhead must not delay all future chords.
      if (edits.length)
        edits = edits.filter((edit) => {
          if (playing && showHands && edit.t <= t + 650) {
            // Do not swap fingerings halfway through a sustained chord.
            const hold = Math.max(edit.pair[0]?.hold ?? 0, edit.pair[1]?.hold ?? 0);
            if (t <= edit.t + hold + 650) return true;
          }
          applyEdit(plan, edit.pair, edit.t);
          return false;
        });
      fading = !showHands && fx.flareVecs.some((flare) => flare.w > 0);
      modelChanged = false;
      keyboard.update(showHands ? t : -Infinity, pressed);
      rig?.visible(showHands);
      const poses = showHands && rig ? sampleHands(plan, t) : undefined;
      const contacts = poses && rig ? rig.pose(poses, keyboard) : undefined;
      if (poses && contacts) keyboard.highlight(poses, contacts, pressed);
      studio.render(camera, contacts);
    },
    dispose() {
      disposed = true;
      skins.forEach((skin) => skin.dispose());
      stopWorker();
      rig?.dispose();
      keyboard.dispose();
      labels.dispose();
      studio.dispose();
    }
  };
}
