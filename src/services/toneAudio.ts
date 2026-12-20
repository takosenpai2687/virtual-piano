import * as Tone from 'tone';
import { StringResonance } from './stringResonance';
import { PianoBank, sampleId, releases } from './pianoBank';
import type { MidiNote } from '@/types/piano';

type Voice = { source: AudioBufferSourceNode; envelope: GainNode };

type Strike = Voice & { key: number; velocity: number; started: number };

export class ToneAudioService {
  private bank?: PianoBank;
  private limiter?: Tone.Limiter;
  private activeNotes = new Map<number, Strike>();
  private sustained = new Map<number, Strike>();
  private resonance?: StringResonance;
  private pedal = 0;
  private scorePedal = 0;
  private manualPedal = false;
  private variants = [0, 0];
  private pedalVoice?: Voice;
  private voices = new Set<Voice>();
  private waiting = new Map<number, symbol>();
  private audioContextReady = false;
  private silentOscillator: OscillatorNode | null = null;

  constructor() {
    // Keep audio context running even when tab is inactive
    document.addEventListener('visibilitychange', async () => {
      if (document.hidden) {
        // Tab is now hidden - start silent oscillator to prevent suspension
        console.log('Tab hidden - starting silent oscillator to maintain audio');
        this.startSilentOscillator();
        if (Tone.context.state !== 'running' && this.audioContextReady) {
          try {
            await Tone.context.resume();
            console.log('Audio context forced to resume in background');
          } catch (error) {
            console.warn('Failed to resume audio context:', error);
          }
        }
      } else {
        // Tab is now visible - stop silent oscillator
        console.log('Tab visible - stopping silent oscillator');
        this.stopSilentOscillator();
        if (Tone.context.state !== 'running' && this.audioContextReady) {
          try {
            await Tone.context.resume();
            console.log('Audio context resumed after tab switch');
          } catch (error) {
            console.warn('Failed to resume audio context:', error);
          }
        }
      }
    });
  }

  private startSilentOscillator(): void {
    if (this.silentOscillator || !this.audioContextReady) return;

    try {
      // Create a silent oscillator to keep audio context alive
      const context = Tone.context.rawContext as AudioContext;
      this.silentOscillator = context.createOscillator();
      const gainNode = context.createGain();

      // Set volume to essentially zero but not completely muted
      gainNode.gain.setValueAtTime(0.001, context.currentTime);

      this.silentOscillator.connect(gainNode);
      gainNode.connect(context.destination);

      // Start the oscillator
      this.silentOscillator.frequency.setValueAtTime(20, context.currentTime); // Very low frequency
      this.silentOscillator.start();

      console.log('Silent oscillator started to maintain audio context');
    } catch (error) {
      console.warn('Failed to start silent oscillator:', error);
    }
  }

  private stopSilentOscillator(): void {
    if (this.silentOscillator) {
      try {
        this.silentOscillator.stop();
        this.silentOscillator.disconnect();
        this.silentOscillator = null;
        console.log('Silent oscillator stopped');
      } catch (error) {
        console.warn('Failed to stop silent oscillator:', error);
      }
    }
  }

  async init(): Promise<void> {
    if (this.bank) return;
    this.limiter = new Tone.Limiter(-2).toDestination();
    this.resonance = new StringResonance(Tone.context.rawContext as AudioContext, this.limiter);
    this.bank = new PianoBank(Tone.context.rawContext as AudioContext);
    // Do not hold up the visual boot sequence for audio downloads.
    void this.bank.warmup();
  }

  async prepare(notes: MidiNote[], time: number, initial = false) {
    if (!this.bank) await this.init();
    if (initial) await this.bank!.warmup();
    await this.bank!.prepare(notes, time, initial);
  }

  private async ensureAudioContextStarted(): Promise<void> {
    if (Tone.context.state !== 'running') {
      try {
        await Tone.start();
        console.log('Tone.js audio context started');
      } catch (error) {
        console.warn('Failed to start audio context:', error);
      }
    }

    // Force resume if suspended (e.g., tab was inactive)
    if (Tone.context.state === 'suspended') {
      await Tone.context.resume();
    }

    // Set ready flag if context is running
    if (Tone.context.state === 'running') {
      this.audioContextReady = true;
    }
  }

  get samplesReady(): boolean {
    return this.bank?.ready ?? false;
  }

  async startAudioContext(): Promise<void> {
    await this.ensureAudioContextStarted();
  }

  playNote(key: number, velocity = 86): void {
    if (!this.bank || !this.limiter || key < 21 || key > 108 || !Number.isInteger(key)) return;
    if (velocity <= 0) {
      this.releaseNote(key);
      return;
    }
    velocity = Number.isFinite(velocity) ? Math.min(127, velocity) : 86;
    if (Tone.context.state === 'suspended')
      void this.ensureAudioContextStarted().catch(console.warn);
    this.waiting.delete(key);
    const sample = this.bank.find(key, velocity);
    if (!sample) {
      const token = Symbol();
      this.waiting.set(key, token);
      void this.bank.load(sampleId(key, velocity)).then(() => {
        if (this.waiting.get(key) !== token) return;
        this.waiting.delete(key);
        if (this.bank?.ready) this.playNote(key, velocity);
      });
      return;
    }
    const previous = this.activeNotes.get(key) ?? this.sustained.get(key);
    if (previous) this.fade(previous, 0.09);
    this.sustained.delete(key);
    const voice = this.sound(sample.buffer, sample.gain, sample.rate, sample.attack, sample.offset);
    voice.envelope.connect(this.resonance!.input);
    const strike = Object.assign(voice, {
      key,
      velocity,
      started: voice.source.context.currentTime
    });
    this.activeNotes.set(key, strike);
    voice.source.addEventListener('ended', () => {
      if (this.activeNotes.get(key) === strike) this.activeNotes.delete(key);
      if (this.sustained.get(key) === strike) this.sustained.delete(key);
    });
  }

  private sound(buffer: AudioBuffer, gain: number, rate = 1, attack = 0.001, offset = 0) {
    const ctx = Tone.context.rawContext as AudioContext;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource(),
      envelope = ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(gain, now + attack);
    source.connect(envelope);
    Tone.connect(envelope, this.limiter!);
    const voice = { source, envelope };
    this.voices.add(voice);
    source.onended = () => {
      source.disconnect();
      envelope.disconnect();
      this.voices.delete(voice);
    };
    source.start(now, offset);
    return voice;
  }

  private effect(name: string, db: number, rate = 1) {
    const buffer = this.bank?.effect(name);
    if (buffer) return this.sound(buffer, 10 ** ((db - 7) / 20), rate);
  }

  setManualPedal(down: boolean) {
    this.manualPedal = down;
    this.setPedal(this.scorePedal);
  }

  setPedal(value: number, silent = false) {
    this.scorePedal = value;
    const previous = this.pedal;
    this.pedal = this.manualPedal ? 127 : value;
    if (this.pedal === previous) return;
    this.resonance?.pedal(this.pedal);
    const down = this.pedal >= 64;
    const wasDown = previous >= 64;
    if (down === wasDown) return;
    if (this.pedalVoice && this.voices.has(this.pedalVoice)) this.fade(this.pedalVoice, 0.055);
    if (!silent) {
      const variant = 1 + (this.variants[down ? 1 : 0]++ % 2);
      this.pedalVoice = this.effect((down ? 'pedalD' : 'pedalU') + variant, down ? -39 : -45);
    }
    if (!down) {
      const attenuation = 10 * Math.log10(Math.max(1, this.sustained.size));
      for (const voice of this.sustained.values()) this.damp(voice, attenuation);
      this.sustained.clear();
    }
  }

  private damp(voice: Strike, attenuation = 0) {
    const { key, velocity, source, started } = voice;
    const half = this.pedal >= 23 && this.pedal < 64 ? (this.pedal - 22) / 42 : 0;
    this.fade(voice, key >= 89 ? 2 : (key < 48 ? 0.56 : 0.36) + half * 1.5);
    const { tail, rate } = releases(key, velocity);
    if (tail) {
      const age = source.context.currentTime - started;
      const decay = velocity < 31 ? 2 : velocity < 45 ? 7 : key >= 77 ? 9 : 6;
      this.effect(
        tail,
        -24 + 20 * Math.log10(velocity / 127) - age * decay - attenuation - half * 6,
        rate
      );
    }
  }

  private fade(voice: Voice, seconds: number) {
    const now = voice.source.context.currentTime;
    voice.envelope.gain.cancelScheduledValues(now);
    voice.envelope.gain.setTargetAtTime(0, now, seconds / 6);
    voice.source.stop(now + seconds);
  }

  releaseNote(key: number) {
    this.waiting.delete(key);
    const voice = this.activeNotes.get(key);
    if (!voice) return;
    this.activeNotes.delete(key);
    const age = voice.source.context.currentTime - voice.started;
    this.effect(
      releases(key, voice.velocity).hammer,
      -37 - 2 * age + 10 * Math.log10(voice.velocity / 127)
    );
    if (this.pedal >= 64 && key < 89) this.sustained.set(key, voice);
    else this.damp(voice);
  }

  stopAllNotes() {
    this.sustained.clear();
    this.manualPedal = false;
    this.setPedal(0, true);
    this.waiting.clear();
    for (const voice of this.voices) this.fade(voice, 0.035);
    this.activeNotes.clear();
  }

  dispose() {
    this.stopSilentOscillator();
    this.stopAllNotes();
    this.resonance?.dispose();
    this.resonance = undefined;
    this.limiter?.dispose();
    this.limiter = undefined;
    this.bank = undefined;
  }
}

export const toneAudio = new ToneAudioService();
