import * as T from 'three';

// Use the exact same fields as the sculpt, so pigment follows the raised veins.
// Blender stores rows from wrist to fingertips, matching the bind-space projection.
export function skinDetail(mesh: T.SkinnedMesh, relief?: Uint8Array) {
  const map = relief
    ? new T.DataTexture(relief, 320, 430)
    : new T.DataTexture(new Uint8Array(4), 1, 1);
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const joints = mesh.skeleton.bones.flatMap((bone, i) => {
    if (!/_0[123]$/.test(bone.name) || bone.name === 'thumb_01') return [];
    const frame = mesh.skeleton.boneInverses[i].clone().multiply(mesh.bindMatrix).invert();
    return [new T.Vector3().setFromMatrixPosition(frame)];
  });
  const { position } = mesh.geometry.attributes;
  const warmth = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    let d = Infinity;
    for (const joint of joints) {
      d = Math.min(d, (position.getX(i) - joint.x) ** 2 + (position.getY(i) - joint.y) ** 2);
    }
    warmth[i] = Math.exp(-d / 0.0016);
  }
  mesh.geometry.setAttribute('aWarmth', new T.BufferAttribute(warmth, 1));
  return map;
}
