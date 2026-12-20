import * as T from 'three';

// Refine curved and articulated regions first, sharing every split across both faces.
// Keep UV seams separate and retain all original vertices in order.
export function subdivideHand(
  source: T.BufferGeometry,
  relief?: Uint8Array,
  targets?: Record<string, number>
) {
  // Same bind-space projection as the Blender baker. Re-evaluate at midpoints:
  // linear interpolation alone would just tessellate the original flat triangles.
  function field(x: number, y: number, channel: number) {
    if (!relief) return 0;
    const u = (x + 0.36) * 500 - 0.5,
      v = (y - 0.7) * 500 - 0.5;
    if (u < 0 || v < 0 || u >= 319 || v >= 429) return 0;
    const a = Math.floor(u),
      b = Math.floor(v),
      k = 4 * (b * 320 + a) + channel;
    const f = u - a,
      g = v - b;
    return (
      ((1 - g) * ((1 - f) * relief[k] + f * relief[k + 4]) +
        g * ((1 - f) * relief[k + 1280] + f * relief[k + 1284])) /
      255
    );
  }
  const { position, normal, skinIndex, skinWeight } = source.attributes;
  const count = position.count;
  const ids = source.index!.array;
  const starts: number[] = [],
    ends: number[] = [],
    triangles: number[] = [];
  const key = (a: number, b: number) => Math.min(a, b) * count + Math.max(a, b);
  // Leave open boundaries (including paired UV seams) in the source topology.
  const uses = new Map<number, number>();
  for (let i = 0; i < ids.length; i++) {
    const e = key(ids[i], ids[i % 3 === 2 ? i - 2 : i + 1]);
    uses.set(e, (uses.get(e) ?? 0) + 1);
  }
  const candidates: { id: number; score: number }[] = [];
  const p0 = new T.Vector3(),
    p1 = new T.Vector3(),
    n0 = new T.Vector3(),
    n1 = new T.Vector3();
  const nail = source.attributes.aNail;
  for (const [id, faces] of uses) {
    if (faces !== 2) continue;
    const a = Math.floor(id / count),
      b = id % count;
    p0.fromBufferAttribute(position, a);
    p1.fromBufferAttribute(position, b);
    n0.fromBufferAttribute(normal, a);
    n1.fromBufferAttribute(normal, b);
    const curvature = 1 - T.MathUtils.clamp(n0.dot(n1), -1, 1);
    const distal = T.MathUtils.smoothstep(Math.max(p0.y, p1.y), 0.78, 1.18);
    const rim = nail ? Math.abs(nail.getX(a) - nail.getX(b)) : 0;
    const x = (p0.x + p1.x) * 0.5,
      y = (p0.y + p1.y) * 0.5;
    const dorsal = T.MathUtils.smoothstep(-(n0.z + n1.z) * 0.5, 0.15, 0.8);
    const anatomy =
      dorsal * Math.max(field(x, y, 0), field(x, y, 1), field(x, y, 2) * 1.5, field(x, y, 3));
    const score =
      Math.min(0.025, p0.distanceTo(p1)) * (0.15 + distal) * (0.15 + Math.sqrt(curvature) + rim) +
      0.018 * anatomy;
    candidates.push({ id, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  const splits = new Map<number, number>();
  for (const { id } of candidates.slice(0, count)) {
    splits.set(id, count + starts.length);
    starts.push(Math.floor(id / count));
    ends.push(id % count);
  }
  // Rotate the triangle to place the single split or single unsplit edge first.
  function two(a: number, b: number, c: number, bc: number, ca: number) {
    triangles.push(c, ca, bc);
    p0.fromBufferAttribute(position, a);
    p1.fromBufferAttribute(position, b);
    n0.fromBufferAttribute(position, c);
    if (
      p0.distanceToSquared(n1.lerpVectors(p1, n0, 0.5)) <
      p1.distanceToSquared(n1.lerpVectors(p0, n0, 0.5))
    )
      triangles.push(a, b, bc, a, bc, ca);
    else triangles.push(a, b, ca, b, bc, ca);
  }
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i],
      b = ids[i + 1],
      c = ids[i + 2];
    const ab = splits.get(key(a, b)),
      bc = splits.get(key(b, c)),
      ca = splits.get(key(c, a));
    if (ab && bc && ca) triangles.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    else if (bc && ca) two(a, b, c, bc, ca);
    else if (ca && ab) two(b, c, a, ca, ab);
    else if (ab && bc) two(c, a, b, ab, bc);
    else if (ab) triangles.push(a, ab, c, ab, b, c);
    else if (bc) triangles.push(b, bc, a, bc, c, a);
    else if (ca) triangles.push(c, ca, b, ca, a, b);
    else triangles.push(a, b, c);
  }
  const size = count + starts.length;
  const result = new T.BufferGeometry();
  result.setIndex(triangles);
  function interpolate(attr: T.BufferAttribute | T.InterleavedBufferAttribute) {
    const n = attr.itemSize;
    const data = new Float32Array(size * n);
    for (let i = 0; i < count; i++)
      for (let j = 0; j < n; j++) data[i * n + j] = attr.getComponent(i, j);
    for (let i = 0; i < starts.length; i++)
      for (let j = 0; j < n; j++)
        data[(count + i) * n + j] = (data[starts[i] * n + j] + data[ends[i] * n + j]) * 0.5;
    return new T.BufferAttribute(data, n);
  }
  for (const [name, attr] of Object.entries(source.attributes)) {
    if (!['skinIndex', 'skinWeight', 'normal'].includes(name))
      result.setAttribute(name, interpolate(attr));
  }
  if (source.morphAttributes.position?.length) {
    result.morphTargetsRelative = source.morphTargetsRelative;
    result.morphAttributes.position = source.morphAttributes.position.map(interpolate);
  }
  const indices = new T.Uint16BufferAttribute(new Uint16Array(size * 4), 4);
  const weights = new T.BufferAttribute(new Float32Array(size * 4), 4);
  indices.copyArray(skinIndex.array);
  weights.copyArray(skinWeight.array);
  result.setAttribute('skinIndex', indices);
  result.setAttribute('skinWeight', weights);
  const out = result.attributes.position;
  const edge = new T.Vector3(),
    p = new T.Vector3(),
    na = new T.Vector3(),
    nb = new T.Vector3();
  const influence = new Map<number, number>();
  for (let i = 0; i < starts.length; i++) {
    const a = starts[i],
      b = ends[i],
      k = count + i;
    // Cubic point-normal edge at t=0.5. Limit displacement to about
    // 0.1 mm, and leave the palmar contact surface flat.
    edge.fromBufferAttribute(position, b).sub(p.fromBufferAttribute(position, a));
    na.fromBufferAttribute(normal, a);
    nb.fromBufferAttribute(normal, b);
    if (na.z + nb.z < 0.5 && na.dot(nb) > 0.4) {
      const offset = na
        .multiplyScalar(-edge.dot(na) / 8)
        .addScaledVector(nb, edge.dot(nb) / 8)
        .clampLength(0, 0.0004);
      p.fromBufferAttribute(out, k).add(offset);
      out.setXYZ(k, p.x, p.y, p.z);
    }
    // Merge by bone ID, since adjacent vertices can order joints differently.
    influence.clear();
    for (const v of [a, b])
      for (let j = 0; j < 4; j++) {
        const id = skinIndex.getComponent(v, j);
        const w = skinWeight.getComponent(v, j);
        if (w) influence.set(id, (influence.get(id) ?? 0) + w);
      }
    const top = [...influence].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, e) => s + e[1], 0);
    top.forEach(([bone, w], j) => {
      indices.setComponent(k, j, bone);
      weights.setComponent(k, j, w / sum);
    });
  }
  if (relief && targets) {
    // Rest-space relief travels through skinning, shadow and reflection passes.
    // Original probes remain on the calibrated palmar surface.
    const sides = ['left', 'right'].map((name) => {
      const delta = new T.BufferAttribute(new Float32Array(size * 3), 3);
      delta.name = 'vein_' + name;
      return delta;
    });
    const morphs = result.morphAttributes.position!;
    const controls = ['index', 'middle', 'ring', 'pinky'].map((name) => ({
      tendon: morphs[targets['extensor_' + name]],
      joint: morphs[targets['knuckle_' + name]],
      bend: morphs[targets['flex_' + name]]
    }));
    const boundary = new Set<number>();
    for (const [id, n] of uses)
      if (n !== 2) {
        boundary.add(Math.floor(id / count));
        boundary.add(id % count);
      }
    for (let i = 0; i < size; i++) {
      if (boundary.has(i)) continue;
      if (i < count) na.fromBufferAttribute(normal, i);
      else
        na.fromBufferAttribute(normal, starts[i - count])
          .add(nb.fromBufferAttribute(normal, ends[i - count]))
          .normalize();
      const dorsal = T.MathUtils.smoothstep(-na.z, 0.24, 0.85);
      const x = out.getX(i),
        y = out.getY(i);
      const plate = result.attributes.aNail?.getX(i) ?? 0;
      if (y < 0.7 || (!dorsal && !plate)) continue;
      const fold = field(x, y, 2) * dorsal * (1 - plate);
      const tendon = field(x, y, 3) * dorsal;
      for (let side = 0; side < 2; side++)
        sides[side].setZ(i, -0.0026 * dorsal * field(x, y, side));
      // Shallow groove at rest. Local corrective weights flatten the groove
      // as that finger bends and raise its extensor independently under load.
      const cap = 0.0013 * plate * plate;
      out.setXYZ(i, x + na.x * cap, y + na.y * cap, out.getZ(i) + na.z * cap + 0.00145 * fold);
      for (const { tendon: ext, joint, bend } of controls) {
        const t = ext?.getZ(i) ?? 0;
        if (t < 0) ext.setZ(i, t - 0.0021 * tendon * Math.min(1, -t / 0.003));
        for (const delta of [joint, bend]) {
          const z = delta?.getZ(i) ?? 0;
          if (z < 0) delta.setZ(i, z - 0.00078 * fold * Math.min(1, -z / 0.002));
        }
      }
    }
    morphs.push(...sides);
  }
  return result;
}
