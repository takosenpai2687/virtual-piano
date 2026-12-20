import { ref, type Ref } from 'vue';
import { PianoEngine, toneAudio } from '@/services/pianoEngine';
import { MIN_MIDI_KEY, type KeyboardRect } from '@/types/piano';

/**
 * Composable for handling keyboard, mouse, and touch interactions with the piano
 */
export function useKeyboardInteraction(
  engine: PianoEngine,
  keyboardRects: Ref<KeyboardRect[]>,
  canvasRef: Ref<HTMLCanvasElement | null>,
  onKeyPress: (midiKey: number) => void
) {
  // Mouse and computer keys have no velocity sensor. Use a normal mezzo-forte strike.
  const manualVelocity = 86;
  const isMouseDown = ref(false);
  const mousePressedKey = ref<number | null>(null);
  // Audio can outlive a physical press, or share its pitch with the MIDI track.
  const held = new Map<string, number>();
  function manualKeys() {
    const keys = new Set(held.values());
    if (mousePressedKey.value !== null) keys.add(mousePressedKey.value);
    return keys;
  }
  function strike(midiKey: number) {
    engine.playSound(midiKey, manualVelocity);
  }

  const onMouseDown = (e: MouseEvent | TouchEvent) => {
    if (!canvasRef.value) return;

    // Prevent default touch behavior (scrolling, zooming)
    if ('touches' in e) {
      e.preventDefault();
    }

    const rect = canvasRef.value.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    let midiKey: number | null | undefined = null;
    const blackKey = keyboardRects.value.find(
      (r) => r.isBlack && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
    );

    if (blackKey) {
      midiKey = blackKey.index + MIN_MIDI_KEY;
    } else {
      midiKey = engine.resolveKeyByMouse(x, y, keyboardRects.value);
    }

    if (!midiKey) return;

    isMouseDown.value = true;
    const currentKeys = engine.getCurrentKeys();

    if (currentKeys.length > 0 && currentKeys.includes(midiKey)) {
      strike(midiKey);
      mousePressedKey.value = midiKey;
      onKeyPress(midiKey);
      return;
    }

    engine.addCurrentKey(midiKey);
    mousePressedKey.value = midiKey;
    strike(midiKey);
    onKeyPress(midiKey);
  };

  const onMouseMove = (e: MouseEvent | TouchEvent) => {
    if (!isMouseDown.value || !canvasRef.value) return;

    // Prevent default touch behavior (scrolling)
    if ('touches' in e) {
      e.preventDefault();
    }

    const rect = canvasRef.value.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    let midiKey: number | null | undefined = null;
    const blackKey = keyboardRects.value.find(
      (r) => r.isBlack && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
    );

    if (blackKey) {
      midiKey = blackKey.index + MIN_MIDI_KEY;
    } else {
      midiKey = engine.resolveKeyByMouse(x, y, keyboardRects.value);
    }

    if (!midiKey) return;

    if (mousePressedKey.value !== null && midiKey && midiKey !== mousePressedKey.value) {
      // Remove visual immediately for the previous key
      engine.removeCurrentKeyVisual(mousePressedKey.value);

      toneAudio.releaseNote(mousePressedKey.value);
      // Start new key immediately
      mousePressedKey.value = midiKey;
      engine.addCurrentKey(midiKey);
      strike(midiKey);
      onKeyPress(midiKey);
    }
  };

  const onMouseUp = () => {
    if (mousePressedKey.value !== null) {
      // Remove visual immediately for instant feedback
      engine.removeCurrentKeyVisual(mousePressedKey.value);

      toneAudio.releaseNote(mousePressedKey.value);
      mousePressedKey.value = null;
    }
    isMouseDown.value = false;
  };

  const onKeyDown = (
    e: KeyboardEvent,
    onSpacePress: () => void,
    onArrowLeft: () => void,
    onArrowRight: () => void
  ) => {
    if (e.code === 'Backquote') {
      e.preventDefault();
      if (!e.repeat) {
        void toneAudio.startAudioContext();
        toneAudio.setManualPedal(true);
      }
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      onSpacePress();
      return;
    }

    // Left arrow key: rewind 10 seconds
    if (e.code === 'ArrowLeft') {
      e.preventDefault();
      onArrowLeft();
      return;
    }

    // Right arrow key: forward 10 seconds
    if (e.code === 'ArrowRight') {
      e.preventDefault();
      onArrowRight();
      return;
    }

    if (e.repeat) return;

    const midiKey = engine.resolveKeyByKeyboard(e.key, e.shiftKey);
    if (!midiKey) return;

    held.set(e.code || e.key, midiKey);
    if (!engine.getCurrentKeys().includes(midiKey)) {
      engine.addCurrentKey(midiKey);
      strike(midiKey);
      onKeyPress(midiKey);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Backquote') {
      toneAudio.setManualPedal(false);
      return;
    }
    if (e.code === 'Space') return;

    const midiKeyReleased = held.get(e.code || e.key);
    held.delete(e.code || e.key);
    if (!midiKeyReleased) return;

    // Remove visual immediately for instant feedback
    engine.removeCurrentKeyVisual(midiKeyReleased);

    toneAudio.releaseNote(midiKeyReleased);
  };

  const cleanup = () => {
    mousePressedKey.value = null;
    isMouseDown.value = false;
    held.clear();
  };

  const blur = () => {
    toneAudio.setManualPedal(false);
    for (const key of manualKeys()) engine.removeCurrentKey(key);
    cleanup();
  };
  return {
    blur,
    manualKeys,
    isMouseDown,
    mousePressedKey,
    onMouseDown,
    onMouseMove,
    onMouseUp,
    onKeyDown,
    onKeyUp,
    cleanup
  };
}
