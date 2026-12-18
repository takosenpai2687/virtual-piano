import { createKeyboard, length } from './keyboard';
import { createRig } from './rig';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { planHands, sampleHands } from './plan';
import type { MidiNote } from '../types/piano';

export async function createStage(canvas: HTMLCanvasElement) {
  const asset = await new GLTFLoader().loadAsync('/pianist.glb');
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setClearColor(0x11131b, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene();
  const rig = createRig(scene, asset.scene);
  const keyboard = createKeyboard(scene);
  const camera = new T.OrthographicCamera(0, 36, 10, 0, 0.1, 60);
  camera.position.set(0, -11, 25);
  const sky = new T.HemisphereLight(0xf7f3ff, 0x745167, 1.2);
  const sun = new T.DirectionalLight(0xfff9f5, 2.38);
  sun.position.set(11, 7, 14);
  sun.shadow.radius = 5;
  sun.shadow.intensity = 0.52;
  sun.target.position.set(18, 3, 0);
  scene.add(sun.target);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -21,
    right: 21,
    bottom: -9,
    top: 9,
    near: 0.1,
    far: 42
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 1024);
  sun.shadow.normalBias = 0.014;
  sun.shadow.bias = -0.0002;
  const rim = new T.DirectionalLight(0xb6d6ff, 1.7);
  rim.position.set(6, 3, 1);
  scene.add(sky, sun, rim);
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
        renderer.setSize(w, Math.round(h * 0.27), false);
        camera.top = length;
        camera.updateProjectionMatrix();
        camera.projectionMatrix.elements[9] = 0.88 / length;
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
      renderer.dispose();
    }
  };
}
