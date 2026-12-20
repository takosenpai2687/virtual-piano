import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

function group(file: string) {
  if (file.startsWith('fx/pedal')) return 'boot';
  if (file.startsWith('fx/rel')) return 'hammer';
  if (file.startsWith('fx/harm')) return 'tail-' + file[7];
  const [root, v] = file.split('-').map(Number);
  if (v === 11 && root % 9 === 6) return 'boot';
  // A phrase often stays in one velocity layer across several pitches.
  // Six neighboring roots per pack avoid pulling unrelated dynamics.
  return Math.floor((root - 21) / 18) + '-' + v;
}

export function pianoPacks(): Plugin {
  const id = 'virtual:piano-packs';
  const packs = new Map<string, Buffer>();
  let serve = false;
  let manifest = '';
  return {
    name: 'piano-packs',
    configResolved(config) {
      serve = config.command === 'serve';
    },
    buildStart() {
      packs.clear();
      const dir = path.resolve('src/assets/piano');
      const groups = new Map<string, string[]>();
      for (const sub of ['', 'fx/']) {
        for (const name of readdirSync(dir + '/' + sub).sort()) {
          if (!name.endsWith('.mp3')) continue;
          const file = sub + name.slice(0, -4),
            key = group(file);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key)!.push(file);
        }
      }
      const entries: Record<string, [number, number, number]> = {};
      const urls: string[] = [],
        sizes: number[] = [];
      for (const [key, files] of groups) {
        let offset = 0;
        const data = Buffer.concat(
          files.map((file) => {
            const src = path.join(dir, file + '.mp3');
            this.addWatchFile(src);
            const bytes = readFileSync(src);
            entries[file] = [urls.length, offset, bytes.length];
            offset += bytes.length;
            return bytes;
          })
        );
        const hash = createHash('sha256').update(data).digest('hex').slice(0, 16);
        const fileName = 'assets/piano-' + key + '-' + hash + '.bin';
        urls.push('/' + fileName);
        sizes.push(data.length);
        if (serve) packs.set('/' + fileName, data);
        else this.emitFile({ type: 'asset', fileName, source: data });
      }
      if (Object.keys(entries).length !== 641) this.error('Incomplete piano sample set');
      manifest = 'export default ' + JSON.stringify({ urls, sizes, entries });
    },
    resolveId(name) {
      if (name === id) return '\0' + id;
    },
    load(name) {
      if (name === '\0' + id) return manifest;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const data = packs.get(req.url ?? '');
        if (!data) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(data);
      });
    }
  };
}
