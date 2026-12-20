import * as Tone from 'tone';
import keys from '@/assets/piano/keys.json';

// Each freely vibrating string returns a decaying train of pulses. Fractional
// delays keep the modes in tune at both 44.1 and 48 kHz. One shared convolution
// lets the pedal excite strings from notes already held, even mid-attack.
function strings(ctx: AudioContext) {
  const rate = ctx.sampleRate;
  const ir = ctx.createBuffer(2, Math.ceil(rate * 1.6), rate);
  for (let key = 21; key < 89; key++) {
    const hz = 440 * 2 ** ((key - 69 + keys[key - 21][1] / 100) / 12);
    for (let side = 0; side < 2; side++) {
      const channel = ir.getChannelData(side);
      const period = (rate / hz) * (1 + (side ? 1 : -1) * 0.0009);
      const start = rate * (0.008 + 0.004 * Math.sin(key * 13 + side * 0.23));
      const decay = rate * (0.45 - 0.0038 * (key - 21));
      const weight = Math.sqrt(220 / hz) * (1 + (side ? 1 : -1) * (key - 54) * 0.009);
      for (let t = start + period; t < channel.length - 1; t += period) {
        const i = Math.floor(t),
          frac = t - i,
          amp = weight * Math.exp(-t / decay);
        channel[i] += amp * (1 - frac);
        channel[i + 1] += amp * frac;
      }
    }
  }
  return ir;
}

export class StringResonance {
  readonly input: GainNode;
  private output: GainNode;
  private convolver: ConvolverNode;
  private high: BiquadFilterNode;
  private low: BiquadFilterNode;
  constructor(
    private ctx: AudioContext,
    limiter: Tone.Limiter
  ) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.gain.value = this.output.gain.value = 0;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highpass';
    this.high.frequency.value = 58;
    this.low = ctx.createBiquadFilter();
    this.low.frequency.value = 3700;
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = strings(ctx);
    this.input.connect(this.high);
    this.high.connect(this.convolver);
    this.convolver.connect(this.low);
    this.low.connect(this.output);
    Tone.connect(this.output, limiter);
  }
  pedal(value: number) {
    const amount = value >= 64 ? 1 : value < 23 ? 0 : value / 80;
    const now = this.ctx.currentTime;
    this.input.gain.setTargetAtTime(amount, now, 0.01);
    this.output.gain.setTargetAtTime(amount ? 0.32 : 0, now, amount ? 0.025 : 0.045);
  }
  dispose() {
    for (const n of [this.input, this.high, this.convolver, this.low, this.output]) n.disconnect();
  }
}
