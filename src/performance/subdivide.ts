import * as T from 'three';

// Split each triangle into four, with a shared point per indexed edge.
// Keep UV seams separate and retain all original vertices in order.
export function subdivideHand(source: T.BufferGeometry) {
  const { position, normal, skinIndex, skinWeight } = source.attributes;
  const count = position.count;
  const edges = new Map<number, number>();
  const starts: number[] = [],
    ends: number[] = [],
    triangles: number[] = [];
  function midpoint(a: number, b: number) {
    const key = Math.min(a, b) * count + Math.max(a, b);
    const existing = edges.get(key);
    if (existing !== undefined) return existing;
    const index = count + starts.length;
    starts.push(a);
    ends.push(b);
    edges.set(key, index);
    return index;
  }
  const ids = source.index!.array;
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i],
      b = ids[i + 1],
      c = ids[i + 2];
    const ab = midpoint(a, b),
      bc = midpoint(b, c),
      ca = midpoint(c, a);
    triangles.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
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
  return result;
}
