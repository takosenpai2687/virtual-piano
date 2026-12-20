const grace = 7 * 86400000;
const hashed = /^([^/\\]+)-[a-zA-Z0-9_-]{8}\.(js|css|mid|midi|png|webp|jpg|woff2|svg)$/;
const piano = /^piano-(?:boot|hammer|tail-[LSV]|\d+-(?:[1-9]|1[0-6]))-[a-f0-9]{16}\.bin$/;
const legacy =
  /^(?:\d{2,3}-\d{1,2}|rel\d{1,2}|pedal[UD][12]|harm(?:L|S|V3)(?:C|Ds|Fs|A)\d)-[a-zA-Z0-9_-]{8}\.mp3$/;

// Only manage direct children emitted by this project. Unknown objects stay put.
export function planCleanup(prefix, local, remote, prior = {}, now = Date.now()) {
  if (!/^[\w-]+(?:\/[\w-]+)*$/.test(prefix)) throw Error('Unsafe OSS prefix');
  const root = prefix + '/assets/';
  const current = new Set(local.filter((x) => x.startsWith('assets/')).map((x) => x.slice(7)));
  const family = (name) => name.replace(hashed, '$1.$2');
  const known = new Set([...current].filter((n) => hashed.test(n)).map(family));
  const pending = {},
    remove = [];
  for (const [key, etag] of remote) {
    if (!key.startsWith(root)) continue;
    const name = key.slice(root.length);
    if (current.has(name)) continue;
    if (
      !legacy.test(name) &&
      !piano.test(name) &&
      !(
        hashed.test(name) &&
        (known.has(family(name)) || prior.current?.includes(name) || prior.pending?.[name])
      )
    )
      continue;
    const old = prior.pending?.[name];
    if (old?.etag === etag && Number.isFinite(old.since) && now - old.since >= grace)
      remove.push(key);
    else pending[name] = old?.etag === etag ? old : { etag, since: now };
  }
  return { remove, state: { current: [...current].sort(), pending } };
}
