<template>
  <button
    type="button"
    :disabled="failed"
    :aria-pressed="enabled"
    :title="failed ? '3D unavailable' : enabled ? 'Switch to 2D' : 'Switch to 3D'"
    class="stage-toggle fixed z-50 rounded-full border border-gray-700 text-sm font-semibold text-white"
    :style="{
      left: '1vh',
      top: '1vh',
      padding: '8px 14px',
      background: enabled ? '#a21b4a' : '#111827ca'
    }"
    @click="toggle"
  >
    {{ failed ? '3D unavailable' : enabled ? '3D · Hands' : '2D · Keys' }}
  </button>
</template>
<script setup lang="ts">
import { ref, onUnmounted, watch, computed, toRaw } from 'vue';
import { type KeyboardRect, type MidiNote } from '../types/piano';
import type { createStage } from '../performance/stage';
import type { FluidFx } from '../performance/fluidFx';
const props = defineProps<{
  notes: MidiNote[];
  playing: boolean;
  time: number;
  keys: KeyboardRect[];
  showLabels: boolean;
  styleName: 'male' | 'female';
}>();
let pipeline: FluidFx | null = null;
const enabled = ref(localStorage.getItem('pianistHands') !== 'off');
const ready = ref(false),
  failed = ref(false);
const visible = computed(() => enabled.value && (props.playing || props.time > 0));
let stage: Awaited<ReturnType<typeof createStage>> | undefined;
let loading: Promise<void> | undefined;
function toggle() {
  enabled.value = !enabled.value;
  localStorage.setItem('pianistHands', enabled.value ? 'on' : 'off');
}
function prepare() {
  stage?.prepare(toRaw(props.notes));
}
function start() {
  if (!pipeline || !enabled.value || stage) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      const { createStage } = await import('../performance/stage');
      if (!pipeline) return;
      const s = await createStage(pipeline);
      if (!pipeline) {
        s.dispose();
        return;
      }
      stage = s;
      stage.setStyle(props.styleName);
      refreshLabels();
      prepare();
      ready.value = true;
    } catch (e) {
      failed.value = true;
      console.warn('Hands unavailable', e);
    } finally {
      loading = undefined;
    }
  })();
  return loading;
}
function waitReady(fx: FluidFx | null) {
  pipeline = fx;
  if (!fx) failed.value = true;
  return start();
}
let last = -1,
  w = 0,
  h = 0,
  previousKeys = '',
  previousVisible = false;
function draw(t: number, width: number, height: number, pressed: Set<number>) {
  if (!stage || !enabled.value || !ready.value) return false;
  const keyState = Array.from(pressed).join(',');
  if (
    t === last &&
    w === width &&
    h === height &&
    previousKeys === keyState &&
    previousVisible === visible.value &&
    (props.playing || !stage.hasUpdates())
  ) {
    stage.present();
    return true;
  }
  previousKeys = keyState;
  previousVisible = visible.value;
  try {
    stage.render(t, width, height, pressed, visible.value, props.playing);
    last = t;
    w = width;
    h = height;
    return true;
  } catch (error) {
    ready.value = false;
    failed.value = true;
    console.warn('Falling back to canvas', error);
    return false;
  }
}
function refreshLabels() {
  stage?.setLabels(props.showLabels ? toRaw(props.keys) : []);
}
watch([() => props.keys, () => props.showLabels], refreshLabels);
defineExpose({ draw, waitReady, enabled, failed });
watch(
  () => props.styleName,
  (style) => {
    stage?.setStyle(style);
    last = -1;
  }
);
watch(enabled, () => {
  last = -1;
  start();
});
watch(
  () => props.notes,
  () => {
    last = -1;
    prepare();
  }
);

onUnmounted(() => {
  pipeline = null;
  stage?.dispose();
});
</script>

<style scoped>
@media (max-width: 1000px) {
  .stage-toggle {
    top: calc(6vh + 40px) !important;
    font-size: 11px;
    padding: 5px 10px !important;
  }
}
</style>
