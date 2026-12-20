// Node 24+ | Incremental sync of large static build assets to Aliyun OSS
// Usage:
//   node scripts/sync-oss.mjs             # upload new/changed files only
//   node scripts/sync-oss.mjs --dry-run   # preview what would be uploaded
import { planCleanup } from './oss-cleanup.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DRY_RUN = process.argv.includes('--dry-run');
const BUCKET = process.env.OSS_BUCKET || 'tako-threejs';
const ENDPOINT = (process.env.OSS_ENDPOINT || 'oss-cn-shanghai.aliyuncs.com').replace(
  /^https?:\/\//,
  ''
);
const PREFIX = (process.env.OSS_PREFIX || 'tako-piano').replace(/^\/+|\/+$/g, '');
const ACCESS_KEY_ID = process.env.OSS_ACCESS_KEY_ID || '';
const ACCESS_KEY_SECRET = process.env.OSS_ACCESS_KEY_SECRET || '';

const DIST_DIR = path.resolve('dist');
const MIME_TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.mid': 'audio/midi',
  '.mp3': 'audio/mpeg',
  '.midi': 'audio/midi',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
};

function mimeOf(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function encodeOssKey(key) {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function signV1(method, contentMd5, contentType, gmtDate, canonicalResource) {
  const stringToSign = [method, contentMd5, contentType, gmtDate, canonicalResource].join('\n');
  const sig = crypto
    .createHmac('sha1', ACCESS_KEY_SECRET)
    .update(stringToSign, 'utf8')
    .digest('base64');
  return `OSS ${ACCESS_KEY_ID}:${sig}`;
}

function walkFiles(dir, baseDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      out.push({ full, rel });
    }
  }
  return out;
}

function collectLocalTargets() {
  const targets = [];
  const glb = path.join(DIST_DIR, 'pianist.glb');
  if (fs.existsSync(glb)) {
    targets.push({ full: glb, rel: 'pianist.glb', cacheControl: 'public, max-age=86400' });
  }
  for (const f of walkFiles(path.join(DIST_DIR, 'assets'), DIST_DIR)) {
    targets.push({ ...f, cacheControl: 'public, max-age=31536000, immutable' });
  }
  return targets;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

async function listRemoteEtags() {
  const etags = new Map();
  let token = '';
  const prefixWithSlash = PREFIX ? `${PREFIX}/` : '';

  while (true) {
    const params = new URLSearchParams({ 'list-type': '2', 'max-keys': '1000' });
    if (prefixWithSlash) params.set('prefix', prefixWithSlash);
    if (token) params.set('continuation-token', token);

    const gmtDate = new Date().toUTCString();
    const auth = signV1('GET', '', '', gmtDate, `/${BUCKET}/`);
    const url = `https://${BUCKET}.${ENDPOINT}/?${params.toString()}`;
    const res = await fetch(url, { headers: { Date: gmtDate, Authorization: auth } });
    if (!res.ok) {
      throw new Error(`OSS ListObjectsV2 failed (${res.status}): ${await res.text()}`);
    }
    const xml = await res.text();
    const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
    let m;
    while ((m = contentsRegex.exec(xml)) !== null) {
      const block = m[1];
      const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/);
      const etagMatch = block.match(/<ETag>([\s\S]*?)<\/ETag>/);
      if (keyMatch && etagMatch) {
        const key = decodeXmlEntities(keyMatch[1]);
        const etag = decodeXmlEntities(etagMatch[1]).replace(/^"|"$/g, '').toLowerCase();
        etags.set(key, etag);
      }
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    const nextToken = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
    if (!truncated) break;
    if (!nextToken) throw Error('Incomplete OSS listing');
    token = decodeXmlEntities(nextToken[1]);
  }
  return etags;
}

async function uploadObject(ossKey, buffer, contentType, cacheControl) {
  const md5Base64 = crypto.createHash('md5').update(buffer).digest('base64');
  const gmtDate = new Date().toUTCString();
  const auth = signV1('PUT', md5Base64, contentType, gmtDate, `/${BUCKET}/${ossKey}`);
  const url = `https://${BUCKET}.${ENDPOINT}/${encodeOssKey(ossKey)}`;

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Date: gmtDate,
      Authorization: auth,
      'Content-Type': contentType,
      'Content-MD5': md5Base64,
      'Cache-Control': cacheControl
    },
    body: buffer
  });
  if (!res.ok) {
    throw new Error(`OSS PutObject failed for ${ossKey} (${res.status}): ${await res.text()}`);
  }
}

async function prune(targets, remote) {
  const local = targets.map((t) => t.rel);
  const entry = local.find((x) => /^assets\/index-[\w-]{8}\.js$/.test(x));
  if (
    !entry ||
    !local.some((x) => x.startsWith('assets/piano-boot-')) ||
    !local.includes('pianist.glb')
  )
    throw Error('Incomplete build, refusing cleanup');
  // Netlify and GitHub Actions deploy independently. Never retire assets while
  // the published HTML still targets a different build.
  const page = await fetch('https://tako-piano.netlify.app/', { cache: 'no-store' });
  if (!page.ok || !(await page.text()).includes('src="/' + entry + '"')) {
    console.warn('Skipping cleanup until the published entry matches ' + entry);
    return;
  }
  const stateKey = PREFIX + '/.sync/asset-retirement.json';
  const prior = remote.has(stateKey) ? await (await requestObject('GET', stateKey)).json() : {};
  const { remove, state } = planCleanup(PREFIX, local, remote, prior);
  console.log('Stale objects in grace period:', Object.keys(state.pending).length);
  for (const key of remove) {
    console.log(DRY_RUN ? 'DRY-RUN DELETE' : 'DELETE', key);
    if (!DRY_RUN) await requestObject('DELETE', key);
  }
  if (!DRY_RUN && JSON.stringify(prior) !== JSON.stringify(state)) {
    await uploadObject(
      stateKey,
      Buffer.from(JSON.stringify(state)),
      'application/json',
      'no-store'
    );
  }
}

async function requestObject(method, key) {
  const date = new Date().toUTCString();
  const auth = signV1(method, '', '', date, '/' + BUCKET + '/' + key);
  const res = await fetch('https://' + BUCKET + '.' + ENDPOINT + '/' + encodeOssKey(key), {
    method,
    headers: { Date: date, Authorization: auth },
    redirect: 'error'
  });
  if (!res.ok) throw Error('OSS ' + method + ' ' + key + ' failed ' + res.status);
  return res;
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist/ directory not found. Run `npm run build` first.');
  }
  const targets = collectLocalTargets();
  if (!targets.length) {
    console.log('No CDN targets found in dist/.');
    return;
  }

  const hasCreds = Boolean(ACCESS_KEY_ID && ACCESS_KEY_SECRET);
  if (!hasCreds && !DRY_RUN) {
    throw new Error('Missing OSS_ACCESS_KEY_ID or OSS_ACCESS_KEY_SECRET environment variables.');
  }

  const remoteEtags = hasCreds ? await listRemoteEtags() : new Map();
  let uploaded = 0;
  let skipped = 0;
  let uploadedBytes = 0;

  for (const item of targets) {
    const ossKey = PREFIX ? `${PREFIX}/${item.rel}` : item.rel;
    const buffer = fs.readFileSync(item.full);
    const localMd5 = crypto.createHash('md5').update(buffer).digest('hex');
    const remoteMd5 = remoteEtags.get(ossKey);

    if (remoteMd5 && remoteMd5 === localMd5) {
      skipped++;
      console.log(`SKIP (unchanged) ${ossKey}`);
      continue;
    }

    const contentType = mimeOf(item.full);
    if (DRY_RUN) {
      console.log(
        `DRY-RUN UPLOAD   ${ossKey} (${(buffer.length / 1024).toFixed(1)} KB, ${contentType})`
      );
    } else {
      await uploadObject(ossKey, buffer, contentType, item.cacheControl);
      console.log(
        `UPLOADED         ${ossKey} (${(buffer.length / 1024).toFixed(1)} KB, ${contentType})`
      );
    }
    uploaded++;
    uploadedBytes += buffer.length;
  }

  if (process.argv.includes('--prune') && hasCreds) await prune(targets, remoteEtags);
  console.log(
    `\nDone (${DRY_RUN ? 'dry-run' : 'live'}): ${uploaded} uploaded (${(uploadedBytes / 1024).toFixed(1)} KB), ${skipped} skipped, target=oss://${BUCKET}/${PREFIX}/`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
