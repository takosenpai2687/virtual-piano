<template>
  <canvas
    v-show="enabled && rendered"
    ref="surface"
    aria-hidden="true"
    class="fixed bottom-0 left-0 pointer-events-none z-20 w-full"
    style="height: 42%"
  />
  <div
    v-if="rendered && enabled && !visible && !mobile"
    class="fixed bottom-0 left-0 w-full pointer-events-none z-20 font-semibold text-center"
    style="height: 24%; font-size: min(0.75vw, 1.6vh)"
  >
    <span
      v-for="key in keys"
      :key="key.index"
      class="absolute"
      :style="{
        left: key.x + key.width / 2 + 'px',
        top: key.isBlack ? '24%' : '72%',
        color: key.isBlack ? 'white' : '#323542',
        transform: 'translateX(-50%)'
      }"
    >
      <template v-if="key.text">
        {{ key.text }}<br />{{ key.isBlack ? '↑' : midiKeyToNote[key.index + MIN_MIDI_KEY][0] }}
      </template>
    </span>
  </div>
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
import { ref, onMounted, onUnmounted, watch, computed, toRaw } from 'vue';
import { MIN_MIDI_KEY, midiKeyToNote, type KeyboardRect, type MidiNote } from '../types/piano';
import type { createStage } from '../performance/stage';
const props = defineProps<{
  notes: MidiNote[];
  playing: boolean;
  time: number;
  keys: KeyboardRect[];
  mobile: boolean;
}>();
const surface = ref<HTMLCanvasElement>();
const enabled = ref(localStorage.getItem('pianistHands') !== 'off');
const ready = ref(false),
  rendered = ref(false),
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
  if (!surface.value || !enabled.value || stage) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      const { createStage } = await import('../performance/stage');
      if (!surface.value) return;
      const s = await createStage(surface.value);
      if (!surface.value) {
        s.dispose();
        return;
      }
      stage = s;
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
function waitReady() {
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
  )
    return true;
  previousKeys = keyState;
  previousVisible = visible.value;
  try {
    stage.render(t, width, height, pressed, visible.value, props.playing);
    rendered.value = true;
    last = t;
    w = width;
    h = height;
    return true;
  } catch (error) {
    ready.value = false;
    rendered.value = false;
    failed.value = true;
    console.warn('Falling back to canvas', error);
    return false;
  }
}
defineExpose({ draw, waitReady });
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
onMounted(start);
onUnmounted(() => stage?.dispose());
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
