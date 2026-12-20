import { computed, type Ref } from 'vue';
import type { MidiNote, KeyboardRect, Bubble } from '@/types/piano';
import {
  noteEmission,
  COLOR_WHEEL,
  MIN_MIDI_KEY,
  PIANO_TOP_RATIO,
  SHADOW_BLUR
} from '@/types/piano';

/**
 * Composable for managing falling note visualization (bubbles)
 * Handles rendering and collision detection with keyboard
 */
export function useNoteVisualization(
  ctx: Ref<CanvasRenderingContext2D | null>,
  midiNotes: Ref<MidiNote[]>,
  keyboardRects: Ref<KeyboardRect[]>,
  playbackTime: Ref<number>,
  canvasHeight: Ref<number>,
  shouldThinBubbles: Ref<boolean>,
  cachedWhiteKeyWidth: Ref<number>,
  cachedBlackKeyWidth: Ref<number>
) {
  const cachedBubbleWidth = computed(() => {
    let width = cachedWhiteKeyWidth.value * 0.54;
    if (shouldThinBubbles.value) {
      width *= 0.5;
    }
    return width;
  });

  const calculateBubbles = (trail: number): Bubble[] => {
    const pianoY = canvasHeight.value * PIANO_TOP_RATIO;
    const bubbles: Bubble[] = [];
    const bubbleWidth = cachedBubbleWidth.value;
    const currentTime = playbackTime.value;

    // Calculate visible time window for early exit optimization
    const minVisibleTime = currentTime - trail;
    const maxVisibleTime = currentTime + pianoY;

    for (const note of midiNotes.value) {
      // Early exit if note hasn't started yet (notes are sorted by time)
      if (note.TimeMs > maxVisibleTime) break;

      // Skip notes that have already passed
      if (note.TimeMs + note.DurationMs < minVisibleTime) continue;
      const midiKey = note.Key;
      const keyIndex = midiKey - MIN_MIDI_KEY;

      // Find the keyboard rect for this key
      const keyRect = keyboardRects.value[keyIndex];
      if (!keyRect) continue;

      // Bubble dimensions (height = duration in pixels)
      const height = note.DurationMs;

      // Calculate bubble bottom Y position
      // The BOTTOM of the bubble should reach pianoY exactly at note.TimeMs
      // Bubble moves at 1 pixel per millisecond
      const age = currentTime - note.TimeMs;
      const bottomY = pianoY + age;
      const y = bottomY - height;

      // Skip bubbles that haven't appeared yet (still above screen)
      if (bottomY < 0) continue;

      // Cache color to avoid redundant calculation
      const color = COLOR_WHEEL[midiKey % COLOR_WHEEL.length];

      // Position bubble centered on key
      const x = keyRect.x + keyRect.width / 2 - bubbleWidth / 2;

      bubbles.push({
        x,
        y,
        width: bubbleWidth,
        height,
        color,
        keyboardRectIndex: keyIndex
      });
    }

    return bubbles;
  };

  const lightenColor = (color: string, percent: number): string => {
    const num = parseInt(color.replace('#', ''), 16);
    const amt = Math.round(2.55 * percent);
    const R = Math.min(255, (num >> 16) + amt);
    const G = Math.min(255, ((num >> 8) & 0x00ff) + amt);
    const B = Math.min(255, (num & 0x0000ff) + amt);
    return `#${(0x1000000 + R * 0x10000 + G * 0x100 + B).toString(16).slice(1)}`;
  };

  const darkenColor = (color: string, percent: number): string => {
    const num = parseInt(color.replace('#', ''), 16);
    const amt = Math.round(2.55 * percent);
    const R = Math.max(0, (num >> 16) - amt);
    const G = Math.max(0, ((num >> 8) & 0x00ff) - amt);
    const B = Math.max(0, (num & 0x0000ff) - amt);
    return `#${(0x1000000 + R * 0x10000 + G * 0x100 + B).toString(16).slice(1)}`;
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
    // Remove shadow
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };

  const drawBubbles = (bubbles: Bubble[], trail: number) => {
    if (!ctx.value) return;
    const pianoY = canvasHeight.value * PIANO_TOP_RATIO;
    const nowSec = playbackTime.value / 1000;

    ctx.value.save();
    ctx.value.beginPath();
    ctx.value.rect(0, 0, ctx.value.canvas.width, pianoY);
    ctx.value.clip();

    // Deterministic hash for stable per-crystal positions inside each note bar
    const hash = (n: number) => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };

    bubbles.forEach((b) => {
      const c = ctx.value!;
      c.save();

      const radius = Math.min(b.width / 2, b.height / 2);

      if (trail > 0) {
        const fade = c.createLinearGradient(0, b.y - trail, 0, b.y + radius);
        fade.addColorStop(0, b.color + '00');
        fade.addColorStop(0.25, b.color + '18');
        fade.addColorStop(0.55, b.color + '61');
        fade.addColorStop(1, b.color + 'ae');
        c.globalAlpha = 0.93 + 0.07 * Math.sin(nowSec * 4 + b.x * 0.035);
        c.fillStyle = fade;
        c.save();
        c.filter = 'blur(2px)';
        c.fillRect(b.x, b.y - trail, b.width, trail + radius);
        c.restore();
        c.globalAlpha = 1;
      }
      if (b.y > pianoY) {
        c.restore();
        return;
      }
      const gradient = c.createLinearGradient(0, 0, 0, pianoY);
      const mainColor = b.color;
      const lighterColor = lightenColor(mainColor, 16);
      const darkerColor = darkenColor(mainColor, 10);

      gradient.addColorStop(0, lighterColor);
      gradient.addColorStop(0.5, mainColor);
      gradient.addColorStop(1, darkerColor);

      c.fillStyle = gradient;
      c.shadowColor = mainColor;
      const emission = noteEmission(b, pianoY);
      c.shadowBlur = SHADOW_BLUR * (1 + emission * 0.5);

      drawRoundRect(c, b.x, b.y, b.width, b.height, radius, true, false);

      if (emission > 0) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = emission * 0.22;
        c.fillStyle = 'white';
        c.fill();
        c.restore();
      }

      // Clip inside the note bar to render internal frosted-ice highlight & glittering crystals
      c.beginPath();
      c.moveTo(b.x + radius, b.y);
      c.lineTo(b.x + b.width - radius, b.y);
      c.quadraticCurveTo(b.x + b.width, b.y, b.x + b.width, b.y + radius);
      c.lineTo(b.x + b.width, b.y + b.height - radius);
      c.quadraticCurveTo(b.x + b.width, b.y + b.height, b.x + b.width - radius, b.y + b.height);
      c.lineTo(b.x + radius, b.y + b.height);
      c.quadraticCurveTo(b.x, b.y + b.height, b.x, b.y + b.height - radius);
      c.lineTo(b.x, b.y + radius);
      c.quadraticCurveTo(b.x, b.y, b.x + radius, b.y);
      c.closePath();
      c.clip();

      // Subtle crystalline glass sheen along the left inner edge
      const sheen = c.createLinearGradient(b.x, b.y, b.x + b.width, b.y);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
      sheen.addColorStop(0.32, 'rgba(255, 255, 255, 0.06)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
      c.fillStyle = sheen;
      c.fillRect(b.x, b.y, b.width, b.height);

      // Internal shimmering ice-crystal glitter facets (时隐时现)
      const firstRow = Math.floor(Math.max(0, b.y - 6) / 14);
      const lastRow = Math.floor(Math.min(pianoY, b.y + b.height + 6) / 14);
      for (let i = firstRow; i <= lastRow; i++) {
        const s = b.keyboardRectIndex * 97.3 + i * 19.7;
        const cx = b.x + b.width * (0.18 + 0.64 * hash(s + 1.1));
        const cy = (i + hash(s + 2.3)) * 14;
        const phase = hash(s + 5.1) * Math.PI * 2;
        const twinkle = 0.5 + 0.5 * Math.sin(nowSec * (0.85 + hash(s + 3.7) * 1.35) + phase);
        const r = (1.1 + hash(s + 7.9) * 1.5) * (0.65 + 0.55 * twinkle);
        // Frosted micro-facet core
        c.fillStyle = `rgba(255, 255, 255, ${(0.28 + 0.67 * twinkle).toFixed(3)})`;
        c.beginPath();
        c.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
        c.fill();

        // Crisp 4-point ice-crystal star glint on peak shimmer
        if (twinkle > 0.32) {
          const arm = r * (1.8 + 1.4 * twinkle);
          c.strokeStyle = `rgba(255, 255, 255, ${(0.75 * twinkle).toFixed(3)})`;
          c.lineWidth = 0.8;
          c.beginPath();
          c.moveTo(cx - arm, cy);
          c.lineTo(cx + arm, cy);
          c.moveTo(cx, cy - arm);
          c.lineTo(cx, cy + arm);
          c.stroke();
        }
      }

      c.restore();
    });

    ctx.value.restore();
  };

  return {
    cachedBubbleWidth,
    calculateBubbles,
    drawBubbles
  };
}
