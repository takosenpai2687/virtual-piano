import { Scene } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { MidiNote } from '../types/piano';
import type { Plan } from './plan';
import { createKeyboard } from './keyboard';
import { createRig } from './rig';
import { refinePlan } from './feedback';

// No renderer or GPU context. The worker runs the same CPU skinning and
// key travel as playback and returns only accepted local changes.
self.onmessage = async ({
  data
}: MessageEvent<{ plan: Plan; notes: MidiNote[]; modelUrl?: string }>) => {
  const scene = new Scene();
  const keyboard = createKeyboard(scene);
  try {
    const modelUrl = data.modelUrl ?? new URL('/pianist.glb', self.location.origin).href;
    const asset = await new GLTFLoader().loadAsync(modelUrl);
    const rig = createRig(scene, asset.scene);
    try {
      keyboard.prepare(data.notes);
      refinePlan(data.plan, data.notes, rig, keyboard, (pair, t) => self.postMessage({ pair, t }));
    } finally {
      rig.dispose();
    }
  } catch (err) {
    console.warn('Hand refinement failed', err);
  } finally {
    keyboard.dispose();
    self.postMessage({ done: true });
  }
};
