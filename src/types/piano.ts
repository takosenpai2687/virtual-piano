// MIDI Note and Piano Types
export interface MidiNote {
  TimeMs: number;
  Key: number;
  DurationMs: number;
  Vel: number;
  // Stored once on the first note so saved JSON scores retain their pedal track.
  Pedals?: { time: number; value: number }[];
}

export interface PianoSheet {
  name: string;
  notes: MidiNote[];
}

export interface KeyboardRect {
  index: number;
  isBlack: boolean;
  wkIndex: number | null;
  bkIndex: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  text: string | null;
}

export interface Bubble {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  keyboardRectIndex: number;
}

// Bars travel one pixel per millisecond. Derive the strike from position so seeking is reversible.
export function noteEmission(bar: Bubble, pianoY: number): number {
  const age = bar.y + bar.height - pianoY;
  if (age < 0 || bar.y >= pianoY) return 0;
  return 0.75 + 0.25 * Math.max(0, 1 - age / 120);
}

export interface AudioElement extends HTMLAudioElement {
  volume: number;
}

// Constants — Full 88-key piano (A0 = MIDI 21 to C8 = MIDI 108)
export const MIN_MIDI_KEY = 21;
export const MAX_MIDI_KEY = 108;
export const N_KEYS = 88;
export const N_WHITE_KEYS = 52;
// Edge-to-edge keyboard with no side border
export const CHEEK_MARGIN_KEYS = 0;
// Vertical viewport layout ratios (keyboard flush with bottom of screen)
export const PIANO_BOTTOM_RATIO = 0;
export const KEYBOARD_HEIGHT_RATIO = 0.24;
export const PIANO_TOP_RATIO = 1 - PIANO_BOTTOM_RATIO - KEYBOARD_HEIGHT_RATIO; // 0.76 from top

export const BG_COLOR = '#0000004a';
export const BLACK = '#000';
export const WHITE = '#FFF';
export const KB_FONT_SIZE = 20;
export const KB_FONT = `bold ${KB_FONT_SIZE}px Verdana`;
export const SHADOW_BLUR = 15;
export const COLOR_WHEEL = [
  '#ffadad',
  '#ffd6a5',
  '#fdffb6',
  '#caffbf',
  '#9bf6ff',
  '#a0c4ff',
  '#bdb2ff',
  '#ffc6ff',
  '#fffffc'
];
export const MIN_VEL = 66;
export const MAX_VEL = 127;
export const VOLUME_DECAY_SPEED = 0.035;

// Full 88-key MIDI-to-note mapping (A0 = 21 through C8 = 108)
const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const midiKeyToNote: Record<number, string> = Object.fromEntries(
  Array.from({ length: N_KEYS }, (_, i) => {
    const midi = MIN_MIDI_KEY + i;
    const octave = Math.floor(midi / 12) - 1;
    const pc = PITCH_NAMES[midi % 12];
    const label = pc.length === 2 ? `${pc[0]}${octave}#` : `${pc}${octave}`;
    return [midi, label];
  })
);

export const noteToKeyboard: Record<string, string> = {
  C7: 'm',
  B6: 'n',
  A6: 'b',
  G6: 'v',
  F6: 'c',
  E6: 'x',
  D6: 'z',
  C6: 'l',
  B5: 'k',
  A5: 'j',
  G5: 'h',
  F5: 'g',
  E5: 'f',
  D5: 'd',
  C5: 's',
  B4: 'a',
  A4: 'p',
  G4: 'o',
  F4: 'i',
  E4: 'u',
  D4: 'y',
  C4: 't',
  B3: 'r',
  A3: 'e',
  G3: 'w',
  F3: 'q',
  E3: '0',
  D3: '9',
  C3: '8',
  B2: '7',
  A2: '6',
  G2: '5',
  F2: '4',
  E2: '3',
  D2: '2',
  C2: '1'
};
