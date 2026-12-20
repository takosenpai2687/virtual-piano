<template>
  <div class="fixed inset-0 bg-gray-900 overflow-hidden select-none">
    <!-- Star Background Component -->
    <StarBackground v-if="!fluidReady" />

    <!-- GPU Navier-Stokes Fluid, Swirling Particles & HDR Bloom Layer -->
    <canvas ref="fluidCanvasRef" class="fluid-fx-canvas"></canvas>

    <!-- Animated Electric Wave Border (fallback if WebGL fluid is unavailable) -->
    <canvas
      v-if="!isLandscapeMobile && !fluidReady"
      ref="waveCanvasRef"
      class="wave-border-canvas"
    ></canvas>

    <!-- Canvas for Piano -->
    <canvas
      ref="canvasRef"
      class="absolute w-full h-full z-10"
      @mousedown="keyboardInteraction?.onMouseDown"
      @mouseup="keyboardInteraction?.onMouseUp"
      @mousemove="keyboardInteraction?.onMouseMove"
      @touchstart="keyboardInteraction?.onMouseDown"
      @touchend="keyboardInteraction?.onMouseUp"
      @touchmove="keyboardInteraction?.onMouseMove"
      @contextmenu.prevent
    />

    <PianistHands
      :keys="keyboardRects"
      :show-labels="!isMobile && showLabels"
      :style-name="handStyle"
      ref="hands"
      :notes="midiNotes"
      :time="playbackTime"
      :playing="isPlaying"
    />

    <!-- Control Panel Component -->
    <ControlPanel
      :is-playing="isPlaying"
      :playback-speed="playbackSpeed"
      :volume="volume"
      :volume-icon="volumeIcon"
      :selected-sheet-key="selectedSheetKey"
      :sheet-keys="sheetKeys"
      :all-sheets="getAllSheets()"
      :play-mode-icon="playModeIcon"
      :play-mode-title="playModeTitle"
      @stop="stop"
      @previous-song="previousSong"
      @next-song="nextSong"
      @toggle-play-pause="togglePlayPause"
      @cycle-speed="cycleSpeed"
      @update-volume="
        (v) => {
          volume = v;
          updateVolume();
        }
      "
      @sheet-change="onSheetChange"
      @delete-sheet="deleteCustomSheet"
      @cycle-play-mode="cyclePlayMode"
      @notes-converted="onNotesConverted"
      @sheet-saved="onSheetSaved"
    />

    <!-- Progress Bar Component -->
    <ProgressBar
      :progress-percentage="progressPercentage"
      :playback-time="playbackTime"
      :total-duration="totalDuration"
      :format-time="formatTime"
      @seek="setTime"
    >
      <button
        v-if="hands?.enabled && !hands.failed"
        type="button"
        class="hand-choice"
        :title="handStyle === 'male' ? 'Switch to female hands' : 'Switch to male hands'"
        @click="switchHands"
      >
        <span aria-hidden="true">{{ handStyle === 'male' ? '♂' : '♀' }}</span>
        {{ handStyle === 'male' ? 'Male' : 'Female' }}
      </button>
      <button
        v-if="!isMobile"
        type="button"
        class="label-toggle"
        :aria-pressed="showLabels"
        aria-label="Keyboard shortcuts"
        :title="showLabels ? 'Hide keyboard shortcuts' : 'Show keyboard shortcuts'"
        @click="toggleLabels"
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M2 12Q6 4.5 12 4.5T22 12Q18 19.5 12 19.5T2 12Z" />
          <circle cx="12" cy="12" r="3" />
          <path v-if="!showLabels" d="M3 3L21 21" stroke="#111827" stroke-width="4" />
          <path v-if="!showLabels" d="M3 3L21 21" />
        </svg>
      </button>
    </ProgressBar>

    <div v-if="loadingScore" class="score-loading" role="status">
      <span aria-hidden="true"
        ><i v-for="n in 5" :key="n" :style="{ animationDelay: n * -110 + 'ms' }"></i
      ></span>
      Loading MIDI…
    </div>

    <!-- Debug Text -->
    <div
      v-if="
        debugText &&
        !isPlaying &&
        (playbackTime === 0 || debugText !== 'PRESS PLAY BUTTON OR SPACE')
      "
      class="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-white/20 font-bold z-20 pointer-events-none select-none tracking-widest whitespace-nowrap"
      style="font-size: 2.5rem"
    >
      {{ debugText }}
    </div>

    <!-- GitHub Link -->
    <a
      href="https://github.com/takosenpai2687/virtual-piano"
      target="_blank"
      rel="noopener noreferrer"
      class="github-link fixed flex items-center justify-center rounded-full bg-gray-900/60 backdrop-blur-md border border-gray-700 text-gray-300 hover:text-white transition-all z-50 group"
      style="top: 1vh; right: 1vh; width: 5vh; height: 5vh; min-width: 40px; min-height: 40px"
    >
      <AppIcon name="github" style="font-size: 2.2vh" />
    </a>

    <!-- Rotate Prompt Component -->
    <RotatePrompt :show="showRotatePrompt" />
  </div>
</template>

<style scoped>
.score-loading {
  position: fixed;
  top: 40%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 30;
  pointer-events: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 19px;
  border: 1px solid #ffffff24;
  border-radius: 24px;
  background: #131827eb;
  color: #f7f5ff;
  font:
    600 14px system-ui,
    sans-serif;
  white-space: nowrap;
  animation: score-appear 120ms ease-out;
}
.score-loading span {
  display: flex;
  gap: 3px;
  align-items: center;
}
.score-loading i {
  width: 3px;
  height: 18px;
  border-radius: 2px;
  background: #ff648d;
  animation: score-wave 750ms ease-in-out infinite alternate;
}
@keyframes score-wave {
  from {
    transform: scaleY(0.25);
  }
  to {
    transform: scaleY(1);
  }
}
@keyframes score-appear {
  from {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .score-loading,
  .score-loading i {
    animation: none;
  }
  .score-loading i:nth-child(even) {
    height: 10px;
  }
}

.hand-choice,
.label-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  min-width: 32px;
  border-radius: 999px;
  background: rgb(17 24 39 / 92%);
  border: 1px solid #374151;
  color: #e5e7eb;
  font-size: 13px;
  font-weight: 600;
}
.hand-choice {
  padding: 0 10px;
}
.hand-choice span {
  color: #f9a8d4;
  font-size: 17px;
}
.label-toggle[aria-pressed='true'] {
  color: #f9a8d4;
}
.hand-choice:hover,
.label-toggle:hover {
  background: #374151;
}
.github-link {
  transition: all 0.3s ease;
}

.github-link:hover {
  background: rgba(255, 255, 255, 0.15);
  backdrop-filter: blur(16px) brightness(1.2);
  box-shadow:
    0 0 20px rgba(255, 255, 255, 0.4),
    0 0 40px rgba(255, 255, 255, 0.2),
    inset 0 0 20px rgba(255, 255, 255, 0.1);
  transform: scale(1.05);
  border-color: rgba(255, 255, 255, 0.4);
}

.github-link:active {
  transform: scale(0.95);
}

/* Play Mode Icon Animation */
@keyframes playModeIconPulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.1);
    opacity: 0.8;
  }
}
</style>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { PianoEngine, toneAudio } from '@/services/pianoEngine';
import { getSheetNames, reloadSheets, getAllSheets, loadSheetByKey } from '@/data/sheets';
import PianistHands from './PianistHands.vue';
import AppIcon from './AppIcon.vue';
import ControlPanel from './ControlPanel.vue';
import ProgressBar from './ProgressBar.vue';
import RotatePrompt from './RotatePrompt.vue';
import StarBackground from './StarBackground.vue';
import * as Tone from 'tone';

// Import composables
import { useParticleEffects } from '@/composables/useParticleEffects';
import { useBackgroundEffects } from '@/composables/useBackgroundEffects';
import { useNoteVisualization } from '@/composables/useNoteVisualization';
import { useWaveAnimation } from '@/composables/useWaveAnimation';
import { usePlaybackControls } from '@/composables/usePlaybackControls';
import { useDeviceDetection } from '@/composables/useDeviceDetection';
import { useKeyboardInteraction } from '@/composables/useKeyboardInteraction';

import type { MidiNote, KeyboardRect, Bubble } from '@/types/piano';
import {
  BG_COLOR,
  WHITE,
  BLACK,
  KB_FONT,
  KB_FONT_SIZE,
  MIN_MIDI_KEY,
  PIANO_TOP_RATIO,
  SHADOW_BLUR,
  COLOR_WHEEL,
  midiKeyToNote
} from '@/types/piano';

// ========================================
// COLOR CONFIGURATION
// Easily customize colors here by changing the hex color codes
// Examples:
//   - Red: '#FF0000'
//   - Blue: '#0000FF'
//   - Green: '#00FF00'
//   - Cyan: '#00FFFF'
//   - Pink: '#FF1493'
//   - Orange: '#FF6B35'
// ========================================
const PIANO_KEYDOWN_COLOR_TOP = '#F50057';
const PIANO_KEYDOWN_COLOR_BOT = '#C2185B';
const WAVE_COLOR = '#F50057'; // Wave border color (Cyan)

const showLabels = ref(localStorage.getItem('pianoLabels') !== 'off');
const handStyle = ref<'male' | 'female'>(
  localStorage.getItem('pianoHandStyle') === 'female' ? 'female' : 'male'
);
function toggleLabels() {
  showLabels.value = !showLabels.value;
  localStorage.setItem('pianoLabels', showLabels.value ? 'on' : 'off');
}
function switchHands() {
  handStyle.value = handStyle.value === 'male' ? 'female' : 'male';
  localStorage.setItem('pianoHandStyle', handStyle.value);
}
const hands = ref<InstanceType<typeof PianistHands>>();
const canvasRef = ref<HTMLCanvasElement | null>(null);
const fluidCanvasRef = ref<HTMLCanvasElement | null>(null);
const fluidReady = ref(false);
let fluidFx: ReturnType<typeof import('@/performance/fluidFx').createFluidFx> | null = null;
let lastFluidTime = 0;
const selectedSheetKey = ref<string>('unravel___animenz');
const songHistory = ref<string[]>([]); // Stack to track previously played songs
const debugText = ref('PRESS PLAY BUTTON OR SPACE');
const customSheet = ref<{ name: string; notes: MidiNote[] } | null>(null);
const pianoY = ref(0);

// Initialize device detection composable
const deviceDetection = useDeviceDetection();
const {
  canvasWidth,
  canvasHeight,
  isMobile,
  showRotatePrompt,
  isLandscapeMobile,
  shouldThinBubbles,
  setupListeners: setupDeviceListeners,
  cleanupListeners: cleanupDeviceListeners
} = deviceDetection;

// Initialize playback controls composable
const playbackControls = usePlaybackControls();
const {
  isPlaying,
  playbackTime,
  totalDuration,
  playbackSpeed,
  volume,
  playMode,
  showVolumeSlider,
  progressPercentage,
  volumeIcon,
  playModeIcon,
  playModeTitle,
  play: playControl,
  pause: pauseControl,
  stop: stopControl,
  togglePlayPause: togglePlayPauseControl,
  cycleSpeed,
  cyclePlayMode,
  formatTime,
  seekTo
} = playbackControls;

// Initialize wave animation composable
let waveFallback = false;
const waveAnimation = useWaveAnimation(WAVE_COLOR);
const { waveCanvasRef, initWaveCanvas, animateWaves, stopWaveAnimation, repositionWave } =
  waveAnimation;

const sheetKeys = ref(getSheetNames());
let ctx: CanvasRenderingContext2D | null = null;
let engine: PianoEngine;
let keyboardRects = ref<KeyboardRect[]>([]);
let midiNotes = ref<MidiNote[]>([]);
let lastFrameTime = 0;
let animationFrameId: number;
let cachedWhiteKeyWidth = ref(0);
let cachedBlackKeyWidth = ref(0);
let activeNoteTimeouts: Map<number, ReturnType<typeof setTimeout>> = new Map(); // Track active note release timeouts

// Initialize composables after ctx is available
let particleEffects: ReturnType<typeof useParticleEffects>;
let backgroundEffects: ReturnType<typeof useBackgroundEffects>;
let noteVisualization: ReturnType<typeof useNoteVisualization>;
let keyboardInteraction: ReturnType<typeof useKeyboardInteraction>;
let handleKeyDown: ((e: KeyboardEvent) => void) | null = null;

const onSheetChange = (key: string) => {
  customSheet.value = null;
  selectedSheetKey.value = key;
  localStorage.setItem('selectedSheetKey', key);
  reset();
};

const onNotesConverted = (notes: MidiNote[], fileName: string, autoPlay?: boolean) => {
  const key = `custom_${fileName.replace(/[^a-zA-Z0-9]/g, '_')}`;
  customSheet.value = { name: fileName, notes };
  selectedSheetKey.value = key;
  localStorage.setItem('selectedSheetKey', key);
  reset();
  if (autoPlay) void play();
};

const onSheetSaved = () => {
  // Reload sheets from localStorage
  reloadSheets();
  sheetKeys.value = getSheetNames();
};

const loadSavedSelection = () => {
  try {
    const savedKey = localStorage.getItem('selectedSheetKey');
    if (savedKey && sheetKeys.value.includes(savedKey)) {
      // Saved selection exists, use it
      selectedSheetKey.value = savedKey;
    } else {
      // No saved selection - use Unravel as default if it exists, otherwise first available
      const defaultKey = 'unravel___animenz';
      if (sheetKeys.value.includes(defaultKey)) {
        selectedSheetKey.value = defaultKey;
      } else {
        selectedSheetKey.value = sheetKeys.value[0] || defaultKey;
      }
      // Update localStorage with the selection
      localStorage.setItem('selectedSheetKey', selectedSheetKey.value);
    }
  } catch (err) {
    console.error('Failed to load saved selection:', err);
    selectedSheetKey.value = 'unravel___animenz';
  }
};

const isCustomSheet = (key: string): boolean => {
  return key.startsWith('custom_');
};

const deleteCustomSheet = async () => {
  const currentKey = selectedSheetKey.value;

  if (!isCustomSheet(currentKey)) {
    return;
  }

  try {
    // Get existing saved sheets from localStorage
    const savedSheetsJson = localStorage.getItem('customSheets');
    const savedSheets = savedSheetsJson ? JSON.parse(savedSheetsJson) : {};

    // Delete the sheet
    delete savedSheets[currentKey];

    // Save back to localStorage
    localStorage.setItem('customSheets', JSON.stringify(savedSheets));

    // Reload sheets
    reloadSheets();
    sheetKeys.value = getSheetNames();

    // Find the next sheet to switch to
    const currentIndex = sheetKeys.value.indexOf(currentKey);
    let nextKey: string;

    if (currentIndex < sheetKeys.value.length - 1) {
      // Switch to the next sheet
      nextKey = sheetKeys.value[currentIndex + 1];
    } else {
      // We're at the end, switch to the first sheet
      nextKey = sheetKeys.value[0];
    }

    onSheetChange(nextKey);
  } catch (err) {
    console.error('Failed to delete sheet:', err);
  }
};

const updateVolume = () => {
  // Update Tone.js master volume
  // Tone.js volume is in decibels: -60 dB (silent) to 0 dB (full)
  // Convert 0-1 linear scale to -60 to 0 dB logarithmic scale
  if (volume.value === 0) {
    Tone.Destination.volume.value = -Infinity;
  } else {
    const dbValue = -60 + volume.value * 60;
    Tone.Destination.volume.value = dbValue;
  }
};

const calcTotalDuration = () => {
  if (!midiNotes.value.length) {
    totalDuration.value = 1000;
    return;
  }
  const pedals = midiNotes.value[0].Pedals;
  totalDuration.value = midiNotes.value.reduce(
    (end, n) => Math.max(end, n.TimeMs + n.DurationMs),
    pedals?.[pedals.length - 1]?.time ?? 0
  );
};

let pendingPlay: symbol | null = null;
const loadingScore = ref(false);
let loadingTimer: ReturnType<typeof setTimeout> | undefined;
function hideScoreLoading() {
  clearTimeout(loadingTimer);
  loadingTimer = undefined;
  loadingScore.value = false;
}

let scoreRequest: symbol | null = null;
let scoreReady: Promise<void> | null = null;
const scheduledAttacks = new Set<ReturnType<typeof setTimeout>>();

function cancelNotes() {
  scheduledAttacks.forEach((timer) => clearTimeout(timer));
  scheduledAttacks.clear();
  activeNoteTimeouts.forEach((timer) => clearTimeout(timer));
  activeNoteTimeouts.clear();
  keyboardInteraction?.cleanup();
  toneAudio.stopAllNotes();
  engine.clearCurrentKeys();
}

let pedalIndex = 0;
function restorePedal() {
  const track = midiNotes.value[0]?.Pedals ?? [];
  pedalIndex = 0;
  while (pedalIndex < track.length && track[pedalIndex].time < playbackTime.value) pedalIndex++;
  toneAudio.setPedal(track[pedalIndex - 1]?.value ?? 0, true);
}

function setTime(time: number) {
  cancelNotes();
  seekTo(time);
  if (isPlaying.value) {
    restorePedal();
    void toneAudio.prepare(midiNotes.value, playbackTime.value, true);
  }
}

const reset = (showLoading = true) => {
  pendingPlay = null;
  isPlaying.value = false;
  playbackTime.value = 0;
  lastFrameTime = 0;
  cancelNotes();
  fluidFx?.clear();
  void initSheet(showLoading);
};

const stop = () => {
  reset(false);
  debugText.value = 'PAUSED';
};

// Invalidate the previous score synchronously. Even A → B → A can finish
// out of order, so compare request identities rather than just song keys.
function initSheet(showLoading = true) {
  const request = (scoreRequest = Symbol());
  const key = selectedSheetKey.value;
  midiNotes.value = [];
  calcTotalDuration();
  hideScoreLoading();
  debugText.value = '';
  const source = customSheet.value ?? getAllSheets()[key];
  const needsFetch = !source?.notes.length && !isCustomSheet(key);
  // The initial screen has its own progress indicator. Skip fast switches.
  if (showLoading && needsFetch) {
    loadingTimer = setTimeout(() => {
      loadingScore.value = true;
    }, 180);
  }
  const load = needsFetch ? loadSheetByKey(key) : Promise.resolve(source);
  scoreReady = load.then((sheet) => {
    if (scoreRequest !== request) return;
    hideScoreLoading();
    if (!sheet?.notes.length) {
      scoreReady = null;
      debugText.value = 'MIDI UNAVAILABLE · PRESS PLAY TO RETRY';
      return;
    }
    midiNotes.value = [...sheet.notes].sort((a, b) => a.TimeMs - b.TimeMs);
    calcTotalDuration();
    if (!debugText.value && !pendingPlay) debugText.value = 'PRESS PLAY BUTTON OR SPACE';
  });
  return scoreReady;
}

const togglePlayPause = () => {
  if (isPlaying.value || pendingPlay) {
    pause();
  } else {
    play();
  }
};

const play = async () => {
  const request = (pendingPlay = Symbol());
  try {
    // Unlock audio within the user gesture, but never start the clock
    // until the selected score and the audio context are both ready.
    await Promise.all([toneAudio.startAudioContext(), scoreReady ?? initSheet()]);
    if (pendingPlay !== request || !midiNotes.value.length) return;
    if (!toneAudio.samplesReady) {
      debugText.value = 'LOADING PIANO…';
    }
    await toneAudio.prepare(
      midiNotes.value,
      playbackTime.value >= totalDuration.value ? 0 : playbackTime.value,
      true
    );
    if (pendingPlay !== request) return;
    if (!toneAudio.samplesReady) throw new Error('Piano samples unavailable');
  } catch (err) {
    if (pendingPlay !== request) return;
    debugText.value = 'PIANO UNAVAILABLE · PRESS PLAY TO RETRY';
    console.error('Failed to start piano:', err);
    return;
  } finally {
    if (pendingPlay === request) pendingPlay = null;
  }

  if (playbackTime.value >= totalDuration.value) {
    playbackTime.value = 0;
  }
  restorePedal();
  debugText.value = '';
  isPlaying.value = true;
  lastFrameTime = performance.now();
};

const pause = () => {
  hideScoreLoading();
  pendingPlay = null;
  cancelNotes();
  debugText.value = 'PAUSED';
  isPlaying.value = false;
};

const getNextSheetKey = (): string | null => {
  return playbackControls.getNextSheetKey(sheetKeys.value, selectedSheetKey.value);
};

const previousSong = () => {
  const key = songHistory.value.pop() ?? sheetKeys.value[0];
  if (!key || key === selectedSheetKey.value) return;
  onSheetChange(key);
  void play();
};

function advanceTo(key: string | null) {
  if (!key) return;
  if (key === selectedSheetKey.value) {
    playbackTime.value = 0;
  } else {
    songHistory.value.push(selectedSheetKey.value);
    onSheetChange(key);
  }
  void play();
}

// Manual navigation follows the list. Automatic navigation respects repeat/shuffle.
const nextSong = () => {
  const keys = sheetKeys.value;
  if (keys.length) advanceTo(keys[(keys.indexOf(selectedSheetKey.value) + 1) % keys.length]);
};

const playNextSong = () => advanceTo(getNextSheetKey());

const playNotesInTimeRange = (fromTime: number, toTime: number) => {
  const track = midiNotes.value[0]?.Pedals;
  while (track && pedalIndex < track.length && track[pedalIndex].time < toTime) {
    const { time, value } = track[pedalIndex++];
    const change = setTimeout(
      () => {
        scheduledAttacks.delete(change);
        toneAudio.setPedal(value);
      },
      Math.max(0, (time - fromTime) / playbackSpeed.value)
    );
    scheduledAttacks.add(change);
  }
  // Find and play all notes that should trigger in this time range
  for (const note of midiNotes.value) {
    const noteStartTime = note.TimeMs;
    const noteEndTime = note.TimeMs + note.DurationMs;

    // Skip notes that haven't started yet
    if (noteStartTime > toTime) break;

    // Skip notes that already finished before this range
    if (noteEndTime < fromTime) continue;

    // If note starts within this time range, trigger it
    if (noteStartTime >= fromTime && noteStartTime < toTime) {
      const midiKey = note.Key;
      const vel = note.Vel || 127;

      // Calculate the delay before playing this note
      const delayMs = Math.max(0, (noteStartTime - fromTime) / playbackSpeed.value);

      // Schedule the note to play at the correct time
      const attack = setTimeout(() => {
        scheduledAttacks.delete(attack);
        engine.addCurrentKey(midiKey);
        engine.playSound(midiKey, vel);

        const adjustedDuration = note.DurationMs / playbackSpeed.value;
        const timeout = setTimeout(() => {
          engine.removeCurrentKey(midiKey);
          engine.setKeyVolume(midiKey, 1.0);
          activeNoteTimeouts.delete(midiKey);
        }, adjustedDuration);

        // Clear any existing timeout for this key
        if (activeNoteTimeouts.has(midiKey)) {
          clearTimeout(activeNoteTimeouts.get(midiKey)!);
        }
        activeNoteTimeouts.set(midiKey, timeout);
      }, delayMs);
      scheduledAttacks.add(attack);
    }
  }
};

const triggerManualPlayEffects = (midiKey: number) => {
  if (!particleEffects) return;

  const keyIndex = midiKey - MIN_MIDI_KEY;
  const keyRect = keyboardRects.value[keyIndex];
  if (!keyRect) return;

  const color = COLOR_WHEEL[midiKey % COLOR_WHEEL.length];
  const bubbleWidth = noteVisualization.cachedBubbleWidth.value;

  const x = keyRect.x + keyRect.width / 2;
  const y = pianoY.value;

  if (fluidFx && canvasWidth.value > 0) {
    fluidFx.triggerKey(x / canvasWidth.value, '#ff3ca8', 1.15);
  } else {
    // Create smoke particles
    if (Math.random() > 0.5) {
      particleEffects.createSmokeParticles(x, y, color);
    }

    // Create electric sparks
    if (Math.random() > 0.4) {
      particleEffects.createElectricSparks(x, y, color, bubbleWidth);
    }

    // Create background wave occasionally
    if (Math.random() > 0.7) {
      backgroundEffects.createBackgroundWave(x, y - 50, color);
    }
  }

  // Add key glow effect
  if (fallbackDrawn) particleEffects.addKeyGlowEffect(keyIndex, color);

  // Trigger music reactive effects
  if (!fluidFx) backgroundEffects.triggerMusicReaction(color);
};

const drawKey = (r: KeyboardRect, currentKeysSet: Set<number>) => {
  if (!ctx) return;

  const isKeyDown = currentKeysSet.has(r.index + MIN_MIDI_KEY);
  const glowEffect = particleEffects.keyGlowEffects.value.get(r.index);

  // Apply pressed-in effect with inset shadow and slight size reduction
  let offsetX = 0;
  let offsetY = 0;
  let widthReduction = 0;
  let heightReduction = 0;

  if (isKeyDown) {
    // Make key appear pressed in
    offsetY = r.height * 0.03; // Push down slightly
    heightReduction = r.height * 0.03; // Make slightly shorter
    if (r.isBlack) {
      widthReduction = r.width * 0.02; // Slight width reduction for black keys
      offsetX = widthReduction / 2; // Center the reduction
    }
  }

  const adjustedRect = {
    x: r.x + offsetX,
    y: r.y + offsetY,
    width: r.width - widthReduction,
    height: r.height - heightReduction
  };

  if (isKeyDown) {
    // Use darker gradient for pressed key
    const gradient = ctx.createLinearGradient(
      adjustedRect.x,
      adjustedRect.y,
      adjustedRect.x,
      adjustedRect.y + adjustedRect.height
    );
    gradient.addColorStop(0, PIANO_KEYDOWN_COLOR_TOP);
    gradient.addColorStop(1, PIANO_KEYDOWN_COLOR_BOT);
    ctx.fillStyle = gradient;
    ctx.strokeStyle = PIANO_KEYDOWN_COLOR_BOT;
  } else if (glowEffect && glowEffect.intensity > 0) {
    // Apply glow effect from bubble hit
    ctx.fillStyle = r.fillStyle;
    ctx.strokeStyle = glowEffect.color;
    ctx.shadowColor = glowEffect.color;
    ctx.shadowBlur = SHADOW_BLUR * 4 * glowEffect.intensity;
    ctx.lineWidth = r.lineWidth + 2 * glowEffect.intensity;
  } else {
    ctx.fillStyle = r.fillStyle;
    ctx.strokeStyle = r.strokeStyle;
  }

  ctx.lineWidth = r.lineWidth;

  if (r.isBlack && !isKeyDown) {
    ctx.shadowBlur = 3;
    ctx.shadowColor = '#888';
    ctx.shadowOffsetX = -5;
    ctx.shadowOffsetY = 5;
  } else if (!isKeyDown) {
    ctx.shadowBlur = 3;
    ctx.shadowColor = '#888';
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }

  if (r.isBlack) {
    drawRoundRect(
      ctx,
      adjustedRect.x,
      adjustedRect.y,
      adjustedRect.width,
      adjustedRect.height,
      5,
      true,
      true
    );

    // Add soft inset shadow on all four sides for pressed black keys
    if (isKeyDown) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';

      const shadowSize = 8;

      // Top shadow
      const topGradient = ctx.createLinearGradient(
        adjustedRect.x,
        adjustedRect.y,
        adjustedRect.x,
        adjustedRect.y + shadowSize
      );
      topGradient.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
      topGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = topGradient;
      drawRoundRect(
        ctx,
        adjustedRect.x,
        adjustedRect.y,
        adjustedRect.width,
        shadowSize,
        5,
        true,
        false
      );

      // Left shadow
      const leftGradient = ctx.createLinearGradient(
        adjustedRect.x,
        adjustedRect.y,
        adjustedRect.x + shadowSize,
        adjustedRect.y
      );
      leftGradient.addColorStop(0, 'rgba(0, 0, 0, 0.4)');
      leftGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = leftGradient;
      ctx.fillRect(adjustedRect.x, adjustedRect.y, shadowSize, adjustedRect.height);

      // Right shadow
      const rightGradient = ctx.createLinearGradient(
        adjustedRect.x + adjustedRect.width,
        adjustedRect.y,
        adjustedRect.x + adjustedRect.width - shadowSize,
        adjustedRect.y
      );
      rightGradient.addColorStop(0, 'rgba(0, 0, 0, 0.4)');
      rightGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = rightGradient;
      ctx.fillRect(
        adjustedRect.x + adjustedRect.width - shadowSize,
        adjustedRect.y,
        shadowSize,
        adjustedRect.height
      );

      // Bottom shadow
      const bottomGradient = ctx.createLinearGradient(
        adjustedRect.x,
        adjustedRect.y + adjustedRect.height,
        adjustedRect.x,
        adjustedRect.y + adjustedRect.height - shadowSize
      );
      bottomGradient.addColorStop(0, 'rgba(0, 0, 0, 0.3)');
      bottomGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = bottomGradient;
      ctx.fillRect(
        adjustedRect.x,
        adjustedRect.y + adjustedRect.height - shadowSize,
        adjustedRect.width,
        shadowSize
      );

      ctx.restore();
    }
  } else {
    ctx.fillRect(adjustedRect.x, adjustedRect.y, adjustedRect.width, adjustedRect.height);
    ctx.strokeRect(adjustedRect.x, adjustedRect.y, adjustedRect.width, adjustedRect.height);

    // Add soft inset shadow on all four sides for pressed white keys
    if (isKeyDown) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';

      const shadowSize = 10;

      // Top shadow
      const topGradient = ctx.createLinearGradient(
        adjustedRect.x,
        adjustedRect.y,
        adjustedRect.x,
        adjustedRect.y + shadowSize
      );
      topGradient.addColorStop(0, 'rgba(0, 0, 0, 0.4)');
      topGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = topGradient;
      ctx.fillRect(adjustedRect.x, adjustedRect.y, adjustedRect.width, shadowSize);

      // Left shadow
      const leftGradient = ctx.createLinearGradient(
        adjustedRect.x,
        adjustedRect.y,
        adjustedRect.x + shadowSize,
        adjustedRect.y
      );
      leftGradient.addColorStop(0, 'rgba(0, 0, 0, 0.3)');
      leftGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = leftGradient;
      ctx.fillRect(adjustedRect.x, adjustedRect.y, shadowSize, adjustedRect.height);

      // Right shadow
      const rightGradient = ctx.createLinearGradient(
        adjustedRect.x + adjustedRect.width,
        adjustedRect.y,
        adjustedRect.x + adjustedRect.width - shadowSize,
        adjustedRect.y
      );
      rightGradient.addColorStop(0, 'rgba(0, 0, 0, 0.3)');
      rightGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = rightGradient;
      ctx.fillRect(
        adjustedRect.x + adjustedRect.width - shadowSize,
        adjustedRect.y,
        shadowSize,
        adjustedRect.height
      );

      // Bottom shadow
      const bottomGradient = ctx.createLinearGradient(
        adjustedRect.x,
        adjustedRect.y + adjustedRect.height,
        adjustedRect.x,
        adjustedRect.y + adjustedRect.height - shadowSize
      );
      bottomGradient.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
      bottomGradient.addColorStop(1, 'transparent');
      ctx.fillStyle = bottomGradient;
      ctx.fillRect(
        adjustedRect.x,
        adjustedRect.y + adjustedRect.height - shadowSize,
        adjustedRect.width,
        shadowSize
      );

      ctx.restore();
    }
  }

  removeShadow();

  // Skip rendering keyboard text on mobile devices
  if (!isMobile.value && showLabels.value) {
    ctx.font = KB_FONT;
    const xOffset = ctx.measureText(r.text || '').width / 2;

    if (r.isBlack) {
      ctx.fillStyle = WHITE;
      const x = adjustedRect.x + adjustedRect.width / 2 - xOffset;
      let y = adjustedRect.y + adjustedRect.height * 0.32;
      ctx.fillText(r.text || '', x, y);
      y += KB_FONT_SIZE * 1.3;
      ctx.fillText('↑', x, y);
    } else {
      ctx.fillStyle = isKeyDown ? WHITE : BLACK;
      const x = adjustedRect.x + adjustedRect.width / 2 - xOffset;
      const y = adjustedRect.y + adjustedRect.height * 0.28;
      ctx.fillText(r.text || '', x, y);

      // Draw note name (A-G) at the bottom of white keys
      const midiKey = r.index + MIN_MIDI_KEY;
      const fullNote = midiKeyToNote[midiKey] || '';
      const noteLetter = fullNote.replace(/[0-9#]/g, ''); // Extract just the letter (A-G)

      if (noteLetter) {
        ctx.font = `bold ${KB_FONT_SIZE + 2}px Verdana`;
        ctx.fillStyle = isKeyDown ? WHITE : '#855';
        const noteXOffset = ctx.measureText(noteLetter).width / 2;
        const noteX = adjustedRect.x + adjustedRect.width / 2 - noteXOffset;
        const noteY = adjustedRect.y + adjustedRect.height * 0.95;
        ctx.fillText(noteLetter, noteX, noteY);
      }
    }
  }
};

const drawRoundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: boolean,
  stroke: boolean
) => {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
  removeShadow();
};

const removeShadow = () => {
  if (!ctx) return;
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
};

let fallbackDrawn = false;
let advancedTo = -1;
let advancedBy = 0;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const update = () => {
  if (!ctx || !canvasRef.value) return;

  if (!fluidFx || fallbackDrawn) ctx.clearRect(0, 0, canvasRef.value.width, canvasRef.value.height);
  if (!fluidFx) {
    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, canvasRef.value.width, canvasRef.value.height);

    // Draw background effects first (behind everything)
    backgroundEffects.drawBackgroundEffects();
  }

  // Use song time for note animation. A pause holds the current trail, and
  // seeking draws the new position without carrying any old pixels along.
  const trail = reducedMotion.matches
    ? 0
    : Math.min(
        172,
        canvasHeight.value * PIANO_TOP_RATIO * 0.25,
        112 * Math.sqrt(playbackSpeed.value)
      );
  const bubbles = noteVisualization.calculateBubbles(trail);

  // Only sweep the interval traversed by playback. Seeking must not
  // trigger every note between the old and new playhead positions.
  const sweep = isPlaying.value && playbackTime.value === advancedTo ? advancedBy : 0;
  advancedTo = -1;
  const pianoYVal = canvasHeight.value * PIANO_TOP_RATIO;
  const wVal = Math.max(1, canvasWidth.value);
  bubbles.forEach((bubble) => {
    // A released note can still have a visible tail above the keys.
    if (bubble.y > pianoYVal) return;
    const x = bubble.x + bubble.width / 2;
    const bottomY = bubble.y + bubble.height;
    const age = bottomY - pianoYVal;
    const isHitting = isPlaying.value
      ? age >= 0 && (sweep > 0 ? age < sweep : age === 0)
      : Math.abs(age) <= 5;
    const isHeldAcrossLine = bubble.y < pianoYVal && bottomY > pianoYVal;

    if (fluidFx) {
      if (isPlaying.value && isHitting) {
        fluidFx.triggerKey(x / wVal, bubble.color, 1.05);
      } else if (isHeldAcrossLine || (!isPlaying.value && isHitting)) {
        fluidFx.sustainKey(x / wVal, bubble.color);
      }
    } else if (isPlaying.value && isHitting) {
      const color = bubble.color;
      if (Math.random() > 0.7) {
        particleEffects.createSmokeParticles(x, pianoYVal, color);
      }
      if (Math.random() > 0.6) {
        particleEffects.createElectricSparks(x, pianoYVal, color, bubble.width);
        backgroundEffects.triggerMusicReaction(color);
      }
      if (Math.random() > 0.7) {
        backgroundEffects.createBackgroundWave(x, pianoYVal - 50, color);
      }
    }

    if (fallbackDrawn && isPlaying.value && isHitting) {
      particleEffects.addKeyGlowEffect(bubble.keyboardRectIndex, bubble.color);
    }
  });

  // Render falling note bars in Three.js GPU shader (subtle emission + ice-crystal glitter)
  // and step the Navier-Stokes fluid + swirling particle simulation.
  if (fluidFx) {
    fluidFx.setNotes(bubbles, canvasWidth.value, pianoYVal, trail, playbackTime.value / 1000);
    const now = performance.now();
    const dtSec = lastFluidTime ? (now - lastFluidTime) / 1000 : 1 / 60;
    lastFluidTime = now;
    fluidFx.render(dtSec);
  } else {
    noteVisualization.drawBubbles(bubbles, trail);
  }

  // Update and draw particles
  if (isPlaying.value) {
    const currentTime = performance.now();

    if (lastFrameTime === 0) {
      lastFrameTime = currentTime;
    }

    // Calculate time delta and apply playback speed
    const deltaMs = (currentTime - lastFrameTime) * playbackSpeed.value;
    lastFrameTime = currentTime;

    // Update all particle effects
    if (!fluidFx) {
      particleEffects.updateSmokeParticles(deltaMs);
      particleEffects.updateSparkParticles(deltaMs);

      backgroundEffects.updateBackgroundWaves(deltaMs);
      backgroundEffects.updateFloatingParticles(deltaMs);
      backgroundEffects.updateMusicReactiveEffects(deltaMs);
    }
    if (fallbackDrawn) particleEffects.updateKeyGlowEffects(deltaMs);

    // Update playback time
    const previousTime = playbackTime.value;
    playbackTime.value += deltaMs;
    advancedTo = playbackTime.value;
    advancedBy = deltaMs;

    void toneAudio.prepare(midiNotes.value, playbackTime.value);
    // Play notes that should trigger in this time range
    playNotesInTimeRange(previousTime, playbackTime.value);

    // Stop if we've reached the end
    if (playbackTime.value >= totalDuration.value) {
      pause();
      playbackTime.value = totalDuration.value;
      // Auto-play next song according to play mode
      playNextSong();
    }
  } else {
    lastFrameTime = 0;
    // Still update particles even when paused
    if (!fluidFx) {
      particleEffects.updateSmokeParticles(16);
      particleEffects.updateSparkParticles(16);

      backgroundEffects.updateBackgroundWaves(16);
      backgroundEffects.updateFloatingParticles(16);
      backgroundEffects.updateMusicReactiveEffects(16);
    }
    if (fallbackDrawn) particleEffects.updateKeyGlowEffects(16);
  }

  // Draw 2D fallback particles only when WebGL fluid FX is unavailable
  if (!fluidFx) {
    particleEffects.drawSmokeParticles();
    particleEffects.drawSparkParticles();
  }

  fallbackDrawn = !hands.value?.draw(
    playbackTime.value,
    canvasWidth.value,
    canvasHeight.value,
    keyboardInteraction?.manualKeys() ?? new Set<number>()
  );
  if (fallbackDrawn) {
    const currentKeysSet = new Set(engine.getCurrentKeys());
    keyboardRects.value.forEach((r) => {
      if (!r.isBlack) drawKey(r, currentKeysSet);
    });
    keyboardRects.value.forEach((r) => {
      if (r.isBlack) drawKey(r, currentKeysSet);
    });
  }

  animationFrameId = requestAnimationFrame(update);
};

const onResize = () => {
  if (!canvasRef.value) return;

  canvasRef.value.width = canvasWidth.value;
  canvasRef.value.height = canvasHeight.value;

  engine.setDimensions(canvasWidth.value, canvasHeight.value);
  keyboardRects.value = engine.createKeyboardRects();

  pianoY.value = canvasHeight.value * PIANO_TOP_RATIO;

  // Cache key dimensions for performance
  cachedWhiteKeyWidth.value = keyboardRects.value[0]?.width || 0;
  cachedBlackKeyWidth.value = keyboardRects.value.find((r) => r.isBlack)?.width || 0;

  calcTotalDuration();

  // Reinitialize floating particles for new screen size
  if (waveFallback && backgroundEffects) {
    backgroundEffects.initFloatingParticles();
  }

  // Reinitialize and reposition wave canvas / fluid FX canvas
  if (fluidFx) {
    fluidFx.resize(canvasWidth.value, Math.round(pianoY.value), canvasHeight.value);
  } else if (waveFallback && waveCanvasRef.value) {
    repositionWave(pianoY.value);
  }

  // Bubbles will be recalculated automatically in the next frame
};

const handleVisibilityChange = () => {
  // Pause playback when tab/window loses focus
  if (document.hidden && (isPlaying.value || pendingPlay)) {
    pause();
  }
};

function bootStep(value: number, label: string) {
  const screen = document.getElementById('boot');
  if (!screen) return;
  screen.style.setProperty('--progress', value + '%');
  screen.querySelector('.meter')?.setAttribute('aria-valuenow', String(value));
  screen.querySelector('span')!.textContent = label;
  screen.querySelector('b')!.textContent = value + '%';
  if (value === 100) {
    screen.classList.add('done');
    setTimeout(() => screen.remove(), 500);
  }
}

onMounted(async () => {
  if (!canvasRef.value) return;

  ctx = canvasRef.value.getContext('2d');
  engine = new PianoEngine();

  bootStep(28, 'Tuning piano');
  const effects = fluidCanvasRef.value ? import('@/performance/fluidFx').catch(() => null) : null;
  await engine.initSounds();

  // Initialize sheet list (metadata only, no MIDI loading yet)
  reloadSheets();
  sheetKeys.value = getSheetNames();

  // Initialize composables after ctx is set
  particleEffects = useParticleEffects(ref(ctx));
  backgroundEffects = useBackgroundEffects(ref(ctx), canvasWidth, canvasHeight);
  noteVisualization = useNoteVisualization(
    ref(ctx),
    midiNotes,
    keyboardRects,
    playbackTime,
    canvasHeight,
    shouldThinBubbles,
    cachedWhiteKeyWidth,
    cachedBlackKeyWidth
  );

  // Initialize keyboard interaction composable
  keyboardInteraction = useKeyboardInteraction(
    engine,
    keyboardRects,
    canvasRef,
    triggerManualPlayEffects
  );

  // Initialize volume
  updateVolume();

  // Load saved play mode from localStorage
  playbackControls.loadSavedSettings();

  onResize();
  loadSavedSelection();
  bootStep(52, 'Reading score');
  await initSheet(false);
  bootStep(78, 'Lighting stage');

  // Initialize GPU Navier-Stokes fluid + swirling particle + bloom canvas
  if (fluidCanvasRef.value) {
    try {
      const module = await effects;
      if (!module) throw new Error('Could not load effects');
      const { createFluidFx } = module;
      fluidFx = createFluidFx(fluidCanvasRef.value);
      fluidFx.resize(canvasWidth.value, Math.round(pianoY.value), canvasHeight.value);
      fluidReady.value = true;
    } catch (err) {
      console.warn('Fluid FX unavailable, falling back to 2D wave', err);
      fluidFx?.dispose();
      fluidFx = null;
    }
  }
  if (!fluidFx) {
    waveFallback = true;
    backgroundEffects.initFloatingParticles();
    initWaveCanvas(pianoY.value);
    animateWaves();
  }

  // Setup device detection listeners (includes resize and orientation change)
  setupDeviceListeners();

  // Setup keyboard listeners with proper event handler
  handleKeyDown = (e: KeyboardEvent) => {
    keyboardInteraction.onKeyDown(
      e,
      togglePlayPause,
      () => setTime(playbackTime.value - 10000),
      () => setTime(playbackTime.value + 10000)
    );
  };

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('blur', keyboardInteraction.blur);
  window.addEventListener('keyup', keyboardInteraction.onKeyUp);
  window.addEventListener('click', handleOutsideClick);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  // Watch for resize to update canvas dimensions
  window.addEventListener('resize', onResize);

  await hands.value?.waitReady(fluidFx);
  update();
  requestAnimationFrame(() => bootStep(100, 'Ready'));
});

const handleOutsideClick = (e: MouseEvent) => {
  // Close volume slider when clicking outside
  const target = e.target as HTMLElement;
  if (showVolumeSlider.value && !target.closest('.relative.flex.items-center.gap-2')) {
    showVolumeSlider.value = false;
  }
};

onUnmounted(() => {
  pendingPlay = null;
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
  }

  // Stop wave animation & dispose GPU fluid FX
  stopWaveAnimation();
  if (fluidFx) {
    fluidFx.dispose();
    fluidFx = null;
  }

  hideScoreLoading();
  scoreRequest = null;
  cancelNotes();

  // Cleanup device detection listeners
  cleanupDeviceListeners();

  window.removeEventListener('resize', onResize);
  if (handleKeyDown) {
    window.removeEventListener('keydown', handleKeyDown);
  }
  if (keyboardInteraction) {
    window.removeEventListener('blur', keyboardInteraction.blur);
    window.removeEventListener('keyup', keyboardInteraction.onKeyUp);
  }
  window.removeEventListener('click', handleOutsideClick);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
});
</script>

<style scoped>
/* Sheet Selector with Ellipsis */
.sheet-selector {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: width 0.15s ease-out;
}

.sheet-selector option {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Hidden element for measuring text width */
.measure-text {
  position: absolute;
  visibility: hidden;
  white-space: nowrap;
  pointer-events: none;
  left: -9999px;
}

/* Volume Slider Styling */
.volume-slider {
  background: linear-gradient(
    to top,
    #10b981 0%,
    #10b981 var(--volume-fill, 70%),
    #374151 var(--volume-fill, 70%),
    #374151 100%
  );
}

.volume-slider::-webkit-slider-thumb {
  appearance: none;
  width: 1.8vh;
  height: 1.8vh;
  min-width: 14px;
  min-height: 14px;
  border-radius: 50%;
  background: linear-gradient(135deg, #10b981, #059669);
  cursor: pointer;
  box-shadow: 0 0.2vh 0.8vh rgba(16, 185, 129, 0.4);
  transition: all 0.2s ease;
}

.volume-slider::-webkit-slider-thumb:hover {
  background: linear-gradient(135deg, #34d399, #10b981);
  transform: scale(1.2);
  box-shadow: 0 0.3vh 1.2vh rgba(16, 185, 129, 0.6);
}

.volume-slider::-webkit-slider-thumb:active {
  transform: scale(1.1);
}

.volume-slider::-moz-range-thumb {
  width: 1.8vh;
  height: 1.8vh;
  min-width: 14px;
  min-height: 14px;
  border-radius: 50%;
  background: linear-gradient(135deg, #10b981, #059669);
  cursor: pointer;
  border: none;
  box-shadow: 0 0.2vh 0.8vh rgba(16, 185, 129, 0.4);
  transition: all 0.2s ease;
}

.volume-slider::-moz-range-thumb:hover {
  background: linear-gradient(135deg, #34d399, #10b981);
  transform: scale(1.2);
  box-shadow: 0 0.3vh 1.2vh rgba(16, 185, 129, 0.6);
}

@keyframes pulse-subtle {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }

  50% {
    opacity: 0.8;
    transform: scale(1.05);
  }
}

.animate-pulse-subtle {
  animation: pulse-subtle 2s ease-in-out infinite;
}

/* GPU Navier-Stokes Fluid + Three.js Ice-Crystal Note Bars + Swirling Particles */
.fluid-fx-canvas {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: 12;
  pointer-events: none;
  user-select: none;
}

/* Animated Electric Wave Border (fallback) */
.wave-border-canvas {
  position: absolute;
  left: 0;
  width: 100%;
  height: 60px;
  z-index: 15;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* Animated Music Icon */
.music-icon-container {
  position: relative;
}

@keyframes music-bounce {
  0%,
  100% {
    transform: translateY(0) scale(1);
  }
  25% {
    transform: translateY(-0.1875rem) scale(1.1);
  }
  50% {
    transform: translateY(0) scale(1);
  }
  75% {
    transform: translateY(-0.125rem) scale(1.05);
  }
}

@keyframes music-glow {
  0%,
  100% {
    filter: drop-shadow(0 0 0.1875rem rgba(236, 72, 153, 0.6));
  }
  50% {
    filter: drop-shadow(0 0 0.5rem rgba(236, 72, 153, 0.9))
      drop-shadow(0 0 0.75rem rgba(236, 72, 153, 0.5));
  }
}

.music-icon-animated {
  animation:
    music-bounce 1.5s ease-in-out infinite,
    music-glow 2s ease-in-out infinite;
  display: inline-block;
}

.music-icon-container:hover .music-icon-animated {
  animation:
    music-bounce 0.8s ease-in-out infinite,
    music-glow 1s ease-in-out infinite;
  color: #f472b6;
}
</style>
