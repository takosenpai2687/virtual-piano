import { computed, type Ref } from 'vue';
import type { MidiNote, KeyboardRect, Bubble } from '@/types/piano';
import { COLOR_WHEEL, MIN_MIDI_KEY, PIANO_TOP_RATIO, SHADOW_BLUR } from '@/types/piano';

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
    let width = cachedWhiteKeyWidth.value - cachedBlackKeyWidth.value;
    if (shouldThinBubbles.value) {
      width *= 0.5;
    }
    return width;
  });

  const calculateBubbles = (): Bubble[] => {
    const pianoY = canvasHeight.value * PIANO_TOP_RATIO;
    const bubbles: Bubble[] = [];
    const bubbleWidth = cachedBubbleWidth.value;
    const currentTime = playbackTime.value;

    // Calculate visible time window for early exit optimization
    const minVisibleTime = currentTime - canvasHeight.value;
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
      const bottomY = pianoY - (note.TimeMs - playbackTime.value);
      const y = bottomY - height;

      // Skip bubbles that haven't appeared yet (still above screen)
      if (bottomY < 0) continue;

      // Skip bubbles that have already passed the piano line
      if (y > pianoY) continue;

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

  const checkBubbleCollision = (bubble: Bubble, pianoY: number): boolean => {
    const bottomY = bubble.y + bubble.height;
    return bottomY >= pianoY - 5 && bottomY <= pianoY + 5;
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

  const drawBubbles = (bubbles: Bubble[]) => {
    if (!ctx.value) return;
    const pianoY = canvasHeight.value * PIANO_TOP_RATIO;
    const nowSec = performance.now() * 0.001;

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

      // Restore the original luminous pastel color gradient per note
      const gradient = c.createLinearGradient(b.x, b.y, b.x, b.y + b.height);
      const mainColor = b.color;
      const lighterColor = lightenColor(mainColor, 30);
      const darkerColor = darkenColor(mainColor, 10);

      gradient.addColorStop(0, lighterColor);
      gradient.addColorStop(0.5, mainColor);
      gradient.addColorStop(1, darkerColor);

      c.fillStyle = gradient;
      c.shadowColor = mainColor;
      c.shadowBlur = SHADOW_BLUR;

      drawRoundRect(c, b.x, b.y, b.width, b.height, radius, true, false);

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
      const crystalCount = Math.min(18, Math.max(2, Math.floor(b.height / 24)));
      const seedBase = b.keyboardRectIndex * 97.3 + Math.round(b.height) * 1.13;
      for (let i = 0; i < crystalCount; i++) {
        const s = seedBase + i * 19.7;
        const fx = hash(s + 1.1);
        const fy = hash(s + 2.3);
        const speed = 1.9 + hash(s + 3.7) * 2.8;
        const phase = hash(s + 5.1) * Math.PI * 2;
        const wave = Math.sin(nowSec * speed + phase);
        if (wave <= 0.15) continue;
        // Sharp crystalline twinkle curve: mostly subtle, briefly sparkling bright
        const twinkle = Math.pow((wave - 0.15) / 0.85, 3.2);
        const cx = b.x + b.width * (0.18 + 0.64 * fx);
        const cy = b.y + b.height * (0.06 + 0.88 * fy);
        if (cy < -6 || cy > pianoY + 6) continue;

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
    checkBubbleCollision,
    drawBubbles
  };
}
