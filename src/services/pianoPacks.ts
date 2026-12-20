import manifest from 'virtual:piano-packs';

// decodeAudioData detaches its input. Only hand it a copy of one sample.
export class PianoPacks {
  private cache = new Map<number, ArrayBuffer>();
  private pending = new Map<number, Promise<ArrayBuffer>>();
  private bytes = 0;
  private failedUntil = new Map<number, number>();

  allowRetry() {
    this.failedUntil.clear();
  }
  private budget = (matchMedia('(pointer: coarse)').matches ? 20 : 64) * 1024 * 1024;

  private async fetchPack(index: number) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 15000);
    try {
      const response = await fetch(manifest.urls[index], { signal: abort.signal });
      if (!response.ok) throw new Error('Pack HTTP ' + response.status);
      const data = await response.arrayBuffer();
      if (data.byteLength !== manifest.sizes[index]) throw new Error('Invalid piano pack length');
      this.cache.set(index, data);
      this.bytes += data.byteLength;
      for (const [key, old] of this.cache) {
        if (this.bytes <= this.budget) break;
        this.cache.delete(key);
        this.bytes -= old.byteLength;
      }
      return data;
    } catch (error) {
      // A single missing pack may be referenced by an entire queue of notes.
      this.failedUntil.set(index, Date.now() + 15000);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async sample(file: string) {
    const [index, start, size] = manifest.entries[file];
    const hit = this.cache.get(index);
    if (hit) {
      this.cache.delete(index);
      this.cache.set(index, hit);
      return hit.slice(start, start + size);
    }
    if ((this.failedUntil.get(index) ?? 0) > Date.now())
      throw Error('Pack temporarily unavailable');
    let task = this.pending.get(index);
    if (!task) {
      task = this.fetchPack(index).finally(() => this.pending.delete(index));
      this.pending.set(index, task);
    }
    return (await task).slice(start, start + size);
  }
}
