import type { MidiNote, Bubble, KeyboardRect } from '@/types/piano';
import {
  MIN_MIDI_KEY,
  MAX_MIDI_KEY,
  N_KEYS,
  N_WHITE_KEYS,
  CHEEK_MARGIN_KEYS,
  KEYBOARD_HEIGHT_RATIO,
  PIANO_TOP_RATIO,
  MIN_VEL,
  MAX_VEL,
  COLOR_WHEEL,
  midiKeyToNote,
  noteToKeyboard,
  BLACK,
  WHITE
} from '@/types/piano';
import { toneAudio } from './toneAudio';

export { toneAudio };

export class PianoEngine {
  private currentMidiKeys: number[] = [];
  private audioLoaded = false;
  private cvHeight = 0;
  private marginLeft = 0;
  private whiteKeyWidth = 0;
  private blackKeyWidth = 0;
  private whiteKeyHeight = 0;
  private blackKeyHeight = 0;

  constructor() {}

  async initSounds(): Promise<void> {
    if (this.audioLoaded) return;

    try {
      await toneAudio.init();
      this.audioLoaded = true;
      console.log('Audio system ready');
    } catch (error) {
      console.error('Failed to initialize audio system:', error);
      // Don't throw - allow keyboard to render even if audio fails
      this.audioLoaded = false;
    }
  }

  playSound(midiKey: number, vel: number): void {
    try {
      toneAudio.playNote(midiKey, vel);
    } catch (err) {
      console.error('Error playing sound:', err);
    }
  }

  updateVolumes(_sustain: boolean): void {
    // Tone.js handles volume decay naturally through release
    // This method can be kept for compatibility but doesn't need to do anything
  }

  addCurrentKey(midiKey: number): void {
    if (!this.currentMidiKeys.includes(midiKey)) {
      this.currentMidiKeys.push(midiKey);
    }
  }

  removeCurrentKey(midiKey: number): void {
    const wasPressed = this.currentMidiKeys.includes(midiKey);
    this.currentMidiKeys = this.currentMidiKeys.filter((k) => k !== midiKey);

    // Release the note in Tone.js when key is removed
    if (wasPressed) {
      toneAudio.releaseNote(midiKey);
    }
  }

  removeCurrentKeyVisual(midiKey: number): void {
    // Remove from visual tracking only, without releasing audio
    this.currentMidiKeys = this.currentMidiKeys.filter((k) => k !== midiKey);
  }

  getCurrentKeys(): number[] {
    return [...this.currentMidiKeys];
  }

  clearCurrentKeys(): void {
    // Release all currently pressed keys
    this.currentMidiKeys.forEach((key) => toneAudio.releaseNote(key));
    this.currentMidiKeys = [];
  }

  setKeyVolume(_midiKey: number, _volume: number): void {
    // Tone.js handles volume through velocity on note trigger
    // This method kept for compatibility
  }

  preprocessMidiNotes(notes: MidiNote[]): MidiNote[] {
    let maxVel = 0;
    let minVel = 127;

    notes.forEach((n) => {
      if (n.Vel < minVel) minVel = n.Vel;
      if (n.Vel > maxVel) maxVel = n.Vel;
    });

    return notes.map((note) => ({
      ...note,
      Vel: MIN_VEL + ((note.Vel - minVel) / (maxVel - minVel)) * (MAX_VEL - MIN_VEL)
    }));
  }

  createBubbles(notes: MidiNote[], keyboardRects: KeyboardRect[]): Bubble[] {
    const validNotes = notes.filter((n) => n.Key >= MIN_MIDI_KEY && n.Key <= MAX_MIDI_KEY);
    const whiteKeyWidth = keyboardRects[0]?.width || 0;
    const blackKeyWidth = keyboardRects.find((r) => r.isBlack)?.width || 0;

    const bubbles: Bubble[] = validNotes.map((midi) => {
      const keyboardRect = keyboardRects[midi.Key - MIN_MIDI_KEY];
      const width = whiteKeyWidth - blackKeyWidth;
      const height = midi.DurationMs;
      const x = keyboardRect.x + keyboardRect.width / 2 - width / 2;
      const y = -(midi.TimeMs + midi.DurationMs);

      return {
        x,
        y,
        width,
        height,
        color: COLOR_WHEEL[midi.Key % COLOR_WHEEL.length],
        keyboardRectIndex: midi.Key - MIN_MIDI_KEY
      };
    });

    return bubbles.sort((a, b) => b.y - a.y);
  }

  updateBubbles(bubbles: Bubble[], keyboardRects: KeyboardRect[], dt: number): Bubble[] {
    const whiteKeyWidth = keyboardRects[0]?.width || 0;
    const blackKeyWidth = keyboardRects.find((r) => r.isBlack)?.width || 0;
    const maxY = this.cvHeight * PIANO_TOP_RATIO;

    const noteWidth = whiteKeyWidth * 0.54;
    return bubbles
      .map((b) => {
        const keyboardRect = keyboardRects[b.keyboardRectIndex];
        return {
          ...b,
          width: noteWidth,
          x: keyboardRect.x + keyboardRect.width / 2 - noteWidth / 2,
          y: b.y + dt
        };
      })
      .filter((b) => b.y < maxY);
  }

  setDimensions(width: number, height: number): void {
    // Match the 3D grand piano horizontal span (52 white keys + left/right cheekblocks).
    const totalKeyWidths = N_WHITE_KEYS + CHEEK_MARGIN_KEYS * 2;
    this.cvHeight = height;
    this.whiteKeyWidth = width / totalKeyWidths;
    this.marginLeft = this.whiteKeyWidth * CHEEK_MARGIN_KEYS;
    this.blackKeyWidth = this.whiteKeyWidth * 0.58;
    this.whiteKeyHeight = height * KEYBOARD_HEIGHT_RATIO;
    this.blackKeyHeight = this.whiteKeyHeight * 0.618;
  }

  createKeyboardRects(): KeyboardRect[] {
    const keyboardRects: KeyboardRect[] = [];
    const keyTopY = this.cvHeight * PIANO_TOP_RATIO;
    const isBlackPitch = (pc: number) => pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;

    let wk = 0;
    let bk = 0;
    for (let i = 0; i < N_KEYS; i++) {
      const midi = MIN_MIDI_KEY + i;
      const black = isBlackPitch(midi % 12);
      const note = midiKeyToNote[midi];
      // Preserve computer keyboard hotkeys only for the original 61-key range (C2-C7).
      const text =
        midi >= 36 && midi <= 96 ? noteToKeyboard[note.slice(0, 2)]?.toUpperCase() || null : null;

      if (!black) {
        keyboardRects.push({
          index: i,
          isBlack: false,
          wkIndex: wk,
          bkIndex: null,
          x: this.marginLeft + wk * this.whiteKeyWidth,
          y: keyTopY,
          width: this.whiteKeyWidth,
          height: this.whiteKeyHeight,
          fillStyle: WHITE,
          strokeStyle: BLACK,
          lineWidth: 1.5,
          text
        });
        wk++;
      } else {
        // Black key straddles the boundary between the previous white key (wk - 1) and next (wk).
        keyboardRects.push({
          index: i,
          isBlack: true,
          wkIndex: null,
          bkIndex: bk,
          x: this.marginLeft + wk * this.whiteKeyWidth - this.blackKeyWidth / 2,
          y: keyTopY,
          width: this.blackKeyWidth,
          height: this.blackKeyHeight,
          fillStyle: BLACK,
          strokeStyle: BLACK,
          lineWidth: 1.0,
          text
        });
        bk++;
      }
    }

    return keyboardRects;
  }

  resolveKeyByMouse(x: number, y: number, keyboardRects: KeyboardRect[]): number | null {
    const wkIndex = Math.floor((x - this.marginLeft) / this.whiteKeyWidth);
    if (wkIndex < 0 || wkIndex >= N_WHITE_KEYS) return null;

    const realIndex = keyboardRects.findIndex((e) => e.wkIndex === wkIndex);
    if (realIndex < 0) return null;
    const keysToCheck = [realIndex, realIndex - 1, realIndex + 1].filter(
      (k) => k >= 0 && k < keyboardRects.length
    );

    for (const k of keysToCheck) {
      if (this.isWithinRect({ x, y }, keyboardRects[k])) {
        return k + MIN_MIDI_KEY;
      }
    }
    return null;
  }

  resolveKeyByKeyboard(key: string, shiftKey: boolean): number | null {
    const lowerKey = key.toLowerCase();
    if (!Object.values(noteToKeyboard).includes(lowerKey)) return null;

    const rawNote = Object.keys(noteToKeyboard).find((k) => noteToKeyboard[k] === lowerKey);
    if (!rawNote) return null;

    const note = shiftKey ? `${rawNote}#` : rawNote;
    const midiKey = Number(
      Object.keys(midiKeyToNote).find((k) => midiKeyToNote[Number(k)] === note)
    );

    return isNaN(midiKey) ? null : midiKey;
  }

  private isWithinRect(pos: { x: number; y: number }, rect: KeyboardRect): boolean {
    return (
      pos.x >= rect.x &&
      pos.x < rect.x + rect.width &&
      pos.y >= rect.y &&
      pos.y < rect.y + rect.height
    );
  }
}
