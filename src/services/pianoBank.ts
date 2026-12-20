import limits from '@/assets/piano/velocity.json';
import keys from '@/assets/piano/keys.json';
import type { MidiNote } from '@/types/piano';

// Accurate-Salamander 6.3, CC BY 3.0. See public/piano-credits.txt.
// Vite emits hashed URLs. Only the lightweight URL table is eager.
const urls = import.meta.glob<string>('../assets/piano/**/*.mp3', {
  eager: true,
  query: '?url',
  import: 'default'
});
type Id = number | string;
const pedals = ['pedalD1', 'pedalD2', 'pedalU1', 'pedalU2'];
export function releases(key: number, velocity: number) {
  const root = Math.round(key / 3) * 3;
  const pitch = ['C', 'Ds', 'Fs', 'A'][(root % 12) / 3] + (Math.floor(root / 12) - 1);
  const layer = velocity >= 45 ? 'L' : velocity >= 31 ? 'S' : 'V3';
  return {
    hammer: 'rel' + (key - 20),
    tail: key < 89 ? 'harm' + layer + pitch : null,
    rate: 2 ** ((key - root) / 12)
  };
}
const baseRoots = Array.from({ length: 10 }, (_, i) => 24 + i * 9);
const startup = new Set(baseRoots.map((root) => root * 100 + 11));

export function sampleId(key: number, velocity: number) {
  const layer = limits.findIndex((max) => velocity <= max) + 1 || 16;
  return keys[key - 21][0] * 100 + layer;
}

export class PianoBank {
  private cache = new Map<Id, AudioBuffer>();
  private pending = new Map<Id, Promise<void>>();
  private bytes = 0;
  private readonly budget = (matchMedia('(pointer: coarse)').matches ? 72 : 128) * 1024 * 1024;
  private lastWindow = -Infinity;
  private retry = new Map<Id, number>();
  private running = 0;
  private queue: Array<() => void> = [];

  constructor(private context: BaseAudioContext) {}

  private async decode(id: Id) {
    const file = typeof id === 'string' ? 'fx/' + id : Math.floor(id / 100) + '-' + (id % 100);
    const url = urls['../assets/piano/' + file + '.mp3'];
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 10000);
    try {
      const response = await fetch(url, { signal: abort.signal });
      if (!response.ok) throw new Error('Sample HTTP ' + response.status);
      const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
      this.cache.set(id, buffer);
      this.bytes += buffer.length * buffer.numberOfChannels * 4;
      for (const [old, b] of this.cache) {
        if (this.bytes <= this.budget) break;
        if (typeof old === 'number' ? startup.has(old) : pedals.includes(old)) continue;
        this.cache.delete(old);
        this.bytes -= b.length * b.numberOfChannels * 4;
      }
      this.retry.delete(id);
    } catch (e) {
      this.retry.set(id, Date.now() + 15000);
      console.warn('Piano sample unavailable', id, e);
    } finally {
      clearTimeout(timer);
    }
  }

  load(id: Id): Promise<void> {
    const hit = this.cache.get(id);
    if (hit) {
      this.cache.delete(id);
      this.cache.set(id, hit);
      return Promise.resolve();
    }
    if ((this.retry.get(id) ?? 0) > Date.now()) return Promise.resolve();
    const existing = this.pending.get(id);
    if (existing) return existing;
    const task = new Promise<void>((resolve) => {
      const run = () => {
        this.running++;
        void this.decode(id).finally(() => {
          this.pending.delete(id);
          this.running--;
          resolve();
          this.queue.shift()?.();
        });
      };
      if (this.running < 5) run();
      else this.queue.push(run);
    });
    this.pending.set(id, task);
    return task;
  }

  async warmup() {
    if (!this.ready && !this.pending.size) this.retry.clear();
    await Promise.all([...startup, ...pedals].map((id) => this.load(id)));
  }

  get ready() {
    return [...this.cache.keys()].some((id) => typeof id === 'number');
  }

  effect(name: string) {
    void this.load(name);
    return this.cache.get(name);
  }

  prepareRelease(key: number, velocity: number) {
    const { hammer, tail } = releases(key, velocity);
    void this.load(hammer);
    if (tail) void this.load(tail);
  }

  // Sorted scores allow jumping directly to a seek position without loading skipped notes.
  async prepare(notes: MidiNote[], time: number, initial = false) {
    if (!initial && time >= this.lastWindow && time < this.lastWindow + 750) return;
    this.lastWindow = time;
    let lo = 0,
      hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (notes[mid].TimeMs < time) lo = mid + 1;
      else hi = mid;
    }
    const ids = new Set<number>();
    const first: Promise<void>[] = [];
    // Allow for the base piano, pedal recordings and upcoming release samples.
    const seconds = this.budget / (this.context.sampleRate * 8);
    const limit = Math.max(4, Math.min(32, Math.floor((seconds - 96) / 13)));
    for (let i = lo; i < notes.length && notes[i].TimeMs < time + 5000 && ids.size < limit; i++) {
      const { Key, Vel, TimeMs } = notes[i];
      if (!keys[Key - 21]) continue;
      const id = sampleId(Key, Vel);
      if (ids.has(id)) continue;
      ids.add(id);
      const task = this.load(id);
      if (initial && TimeMs < time + 1250) first.push(task);
    }
    for (let i = lo; i < notes.length && i < lo + limit && notes[i].TimeMs < time + 2000; i++) {
      const { Key, Vel } = notes[i];
      if (keys[Key - 21]) this.prepareRelease(Key, Vel);
    }
    await Promise.all(first);
  }

  // A cold key can sound immediately from a nearby recording while its exact layer loads.
  find(key: number, velocity: number) {
    const id = sampleId(key, velocity);
    void this.load(id);
    this.prepareRelease(key, velocity);
    let best = id;
    if (!this.cache.has(id)) {
      let cost = Infinity;
      for (const candidate of this.cache.keys()) {
        if (typeof candidate !== 'number') continue;
        const distance =
          Math.abs(Math.floor(candidate / 100) - key) +
          0.32 * Math.abs((candidate % 100) - (id % 100));
        if (distance < cost) {
          best = candidate;
          cost = distance;
        }
      }
    }
    const buffer = this.cache.get(best);
    if (!buffer) return;
    const row = keys[key - 21];
    const [, cents, offset, attack] = row;
    const db = row[3 + (best % 100)];
    return {
      buffer,
      rate: 2 ** ((key - Math.floor(best / 100) + cents / 100) / 12),
      offset: offset / 48000,
      attack,
      gain: 10 ** ((db - 7) / 20) * (velocity / 127) ** 1.55
    };
  }
}
