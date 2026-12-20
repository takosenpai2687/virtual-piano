<template>
  <div
    class="controls fixed left-1/2 transform -translate-x-1/2 flex items-center justify-center bg-gray-900/80 backdrop-blur-xl rounded-full shadow-2xl border border-gray-700 z-50 text-white transition-all hover:bg-gray-900/95"
  >
    <!-- Upload -->
    <MidiUploader
      @notesConverted="
        (notes, fileName, autoPlay) => emit('notesConverted', notes, fileName, autoPlay)
      "
      @sheetSaved="emit('sheetSaved')"
    />

    <div class="divider bg-gray-700"></div>

    <!-- Stop Button -->
    <button
      @click="emit('stop')"
      class="flex items-center justify-center rounded-full hover:bg-gray-700 hover:text-red-400 transition-all text-gray-300 active:scale-95"
      title="Stop"
    >
      <AppIcon name="stop" />
    </button>

    <!-- Previous Song Button -->
    <button
      @click="emit('previousSong')"
      class="flex items-center justify-center rounded-full hover:bg-gray-700 hover:text-pink-400 transition-all text-gray-300 active:scale-95"
      title="Previous Song"
    >
      <AppIcon name="step-backward" />
    </button>

    <!-- Play/Pause Button -->
    <button
      @click="emit('togglePlayPause')"
      class="play rounded-full bg-gradient-to-br from-pink-600 to-red-600 hover:from-pink-500 hover:to-red-500 flex items-center justify-center text-white shadow-lg shadow-pink-600/30 transition-all active:scale-95"
    >
      <AppIcon :name="isPlaying ? 'pause' : 'play'" />
    </button>

    <!-- Next Song Button -->
    <button
      @click="emit('nextSong')"
      class="flex items-center justify-center rounded-full hover:bg-gray-700 hover:text-pink-400 transition-all text-gray-300 active:scale-95"
      title="Next Song"
    >
      <AppIcon name="step-forward" />
    </button>

    <div class="divider bg-gray-700"></div>

    <!-- Speed Control -->
    <button
      @click="emit('cycleSpeed')"
      class="speed flex items-center justify-center rounded-full hover:bg-gray-700 hover:text-blue-400 transition-all text-gray-300 font-bold active:scale-95"
      :title="`Playback Speed: ${playbackSpeed}x`"
    >
      <AppIcon name="gauge-high" />
      {{ playbackSpeed }}x
    </button>

    <div class="divider bg-gray-700"></div>

    <!-- Volume Control -->
    <div class="relative flex items-center">
      <button
        @click="showVolumeSlider = !showVolumeSlider"
        class="flex items-center justify-center rounded-full hover:bg-gray-700 hover:text-green-400 transition-all text-gray-300 relative group active:scale-95"
        :title="`Volume: ${Math.round(volume * 100)}%`"
      >
        <AppIcon
          :name="volumeIcon as IconName"
          :class="['transition-all', volume > 0 ? 'animate-pulse-subtle' : '']"
        />
      </button>

      <!-- Volume Slider Popup -->
      <Transition
        enter-active-class="transition-all duration-200 ease-out"
        enter-from-class="opacity-0 translate-y-2 scale-95"
        enter-to-class="opacity-100 translate-y-0 scale-100"
        leave-active-class="transition-all duration-150 ease-in"
        leave-from-class="opacity-100 translate-y-0 scale-100"
        leave-to-class="opacity-0 translate-y-2 scale-95"
      >
        <div
          v-if="showVolumeSlider"
          class="absolute left-1/2 transform -translate-x-1/2 bg-gray-800/95 backdrop-blur-xl border border-gray-600 rounded-xl shadow-2xl z-50"
          style="top: calc(100% + var(--popup-gap, 8px)); padding: 8px"
        >
          <div class="flex flex-col items-center" style="gap: 6px; width: 36px">
            <span class="text-gray-400 font-bold" style="font-size: 13px"
              >{{ Math.round(volume * 100) }}%</span
            >
            <input
              type="range"
              :value="volume"
              @input="emit('updateVolume', ($event.target as HTMLInputElement).valueAsNumber)"
              min="0"
              max="1"
              step="0.01"
              class="volume-slider appearance-none bg-gray-700 rounded-full cursor-pointer"
              style="
                height: clamp(90px, 16vh, 140px);
                width: 6px;
                writing-mode: vertical-lr;
                direction: rtl;
              "
              :style="{ '--volume-fill': volume * 100 + '%' }"
            />
            <button
              @click="emit('updateVolume', volume > 0 ? 0 : 0.7)"
              class="text-gray-400 hover:text-white transition-colors"
              style="font-size: 13px"
            >
              <AppIcon :name="volume > 0 ? 'volume-off' : 'volume-up'" />
            </button>
          </div>
        </div>
      </Transition>
    </div>

    <div class="divider bg-gray-700"></div>

    <!-- Sheet Selector -->
    <div class="song relative group flex items-center">
      <!-- Animated Music Icon -->
      <div class="music-icon-container flex items-center justify-center" title="Select a song">
        <AppIcon name="music" class="text-pink-400 music-icon-animated" />
      </div>

      <div class="song-title">
        <span class="invisible font-bold">{{
          allSheets[selectedSheetKey]?.name || selectedSheetKey
        }}</span
        ><select
          aria-label="Select a song"
          :value="selectedSheetKey"
          @change="emit('sheetChange', ($event.target as HTMLSelectElement).value)"
          class="sheet-selector bg-transparent text-gray-200 font-bold focus:outline-none cursor-pointer appearance-none hover:text-white active:scale-95"
        >
          <option v-for="key in sheetKeys" :key="key" :value="key" class="bg-gray-800 text-white">
            {{ allSheets[key]?.name || key }}
          </option>
        </select>
        <div
          class="absolute top-1/2 transform -translate-y-1/2 pointer-events-none text-gray-400"
          style="right: 5px"
        >
          <AppIcon name="chevron-down" style="font-size: 13px" />
        </div>
      </div>

      <!-- Delete Button (only for custom sheets) -->
      <button
        v-if="selectedSheetKey.startsWith('custom_')"
        @click="emit('deleteSheet')"
        class="flex items-center justify-center rounded-full hover:bg-red-600 hover:text-white transition-all text-red-400 active:scale-95"
        title="Delete this song"
      >
        <AppIcon name="trash" />
      </button>
    </div>

    <div class="divider bg-gray-700"></div>

    <!-- Play Mode Control -->
    <button
      @click="emit('cyclePlayMode')"
      class="flex items-center justify-center rounded-full hover:bg-gray-700 hover:text-purple-400 transition-all text-gray-300 active:scale-95 relative group"
      :title="playModeTitle"
    >
      <!-- Inline SVG Icon -->
      <AppIcon
        v-if="playModeIcon.type === 'icon'"
        :name="playModeIcon.icon as IconName"
        class="transition-all duration-300"
        :style="{ animation: 'playModeIconPulse 2s ease-in-out infinite' }"
      />
      <!-- Custom SVG Icon for Single Loop -->
      <svg
        v-else-if="playModeIcon.type === 'svg' && playModeIcon.icon === 'single-loop'"
        class="transition-all duration-300"
        :style="{ animation: 'playModeIconPulse 2s ease-in-out infinite' }"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-2.636-6.364L21 8.25V2.25h-6l2.879 2.879"></path>
        <text
          x="12"
          y="16"
          text-anchor="middle"
          fill="currentColor"
          font-size="10"
          font-weight="bold"
          stroke="none"
        >
          1
        </text>
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import AppIcon, { type IconName } from './AppIcon.vue';
import MidiUploader from './MidiUploader.vue';

defineProps<{
  isPlaying: boolean;
  playbackSpeed: number;
  volume: number;
  volumeIcon: string;
  selectedSheetKey: string;
  sheetKeys: string[];
  allSheets: Record<string, any>;
  playModeIcon: { type: string; icon: string };
  playModeTitle: string;
}>();

const emit = defineEmits<{
  (e: 'stop'): void;
  (e: 'previousSong'): void;
  (e: 'nextSong'): void;
  (e: 'togglePlayPause'): void;
  (e: 'cycleSpeed'): void;
  (e: 'updateVolume', volume: number): void;
  (e: 'sheetChange', key: string): void;
  (e: 'deleteSheet'): void;
  (e: 'cyclePlayMode'): void;
  (e: 'notesConverted', notes: any[], fileName: string, autoPlay?: boolean): void;
  (e: 'sheetSaved'): void;
}>();

const showVolumeSlider = ref(false);
</script>

<style scoped>
.controls {
  --button: 36px;
  --icon: 18px;
  top: max(6px, env(safe-area-inset-top));
  width: max-content;
  max-width: calc(100% - 2 * max(6px, env(safe-area-inset-left), env(safe-area-inset-right)));
  padding: 4px 6px;
  gap: 2px;
  font-size: 14px;
  line-height: 1.25;
  -webkit-text-size-adjust: 100%;
}
.controls > :not(.song) {
  flex-shrink: 0;
}
.controls button.rounded-full,
.music-icon-container {
  flex: none;
  width: var(--button);
  height: var(--button);
  font-size: var(--icon);
}
.controls button.play {
  width: 40px;
  height: 40px;
  font-size: 21px;
}
.controls button.speed {
  width: auto;
  min-width: var(--button);
  padding: 0 6px;
  gap: 5px;
  font-size: inherit;
  white-space: nowrap;
}
.speed svg {
  font-size: var(--icon);
}
.divider {
  width: 1px;
  height: 20px;
  margin: 0 2px;
}
.song {
  min-width: 0;
}
.music-icon-container {
  width: 24px;
}
.song-title {
  position: relative;
  min-width: 0;
  max-width: min(42vw, 32rem);
  overflow: hidden;
}
.song-title span {
  display: block;
  white-space: nowrap;
  padding: 0 24px 0 4px;
  line-height: var(--button);
}
.sheet-selector {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  padding: 0 23px 0 4px;
  font: inherit;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 800px) {
  .controls {
    --button: 34px;
    --icon: 17px;
    gap: 1px;
    padding: 3px 4px;
    font-size: 13px;
  }
  .divider {
    display: none;
  }
}
@media (max-width: 540px) {
  .music-icon-container,
  .speed svg {
    display: none;
  }
  .controls button.speed {
    padding: 0 3px;
  }
}
@media (max-width: 440px) {
  .controls {
    --popup-gap: 43px;
    flex-wrap: wrap;
    width: calc(100% - 12px);
    border-radius: 20px;
  }
  .song {
    order: 1;
    flex: 1 0 100%;
    justify-content: center;
  }
  .song-title {
    max-width: 100%;
  }
}

.sheet-selector option {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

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
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: linear-gradient(135deg, #10b981, #059669);
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4);
  transition: all 0.2s ease;
}

.volume-slider::-webkit-slider-thumb:hover {
  background: linear-gradient(135deg, #34d399, #10b981);
  transform: scale(1.2);
  box-shadow: 0 3px 12px rgba(16, 185, 129, 0.6);
}

.volume-slider::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: linear-gradient(135deg, #10b981, #059669);
  cursor: pointer;
  border: none;
  box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4);
  transition: all 0.2s ease;
}

.volume-slider::-moz-range-thumb:hover {
  background: linear-gradient(135deg, #34d399, #10b981);
  transform: scale(1.2);
  box-shadow: 0 3px 12px rgba(16, 185, 129, 0.6);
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
