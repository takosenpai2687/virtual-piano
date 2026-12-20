import * as T from 'three';
import type { sampleHands } from './plan';

type Pose = ReturnType<typeof sampleHands>[number];

const lanes = ['index', 'middle', 'ring', 'pinky'];

// The GLB omits split normals to preserve the original vertex numbering.
// Generate relative normal deltas once for the two meshes sharing this geometry.
export function prepareNormals(g: T.BufferGeometry) {
  g.computeVertexNormals();
  if (typeof document === 'undefined' || !g.morphAttributes.position || g.morphAttributes.normal)
    return;
  const temp = new T.BufferGeometry();
  temp.setIndex(g.index);
  const rest = g.attributes.position;
  const n = g.attributes.normal;
  const points = new T.Float32BufferAttribute(new Float32Array(rest.count * 3), 3);
  temp.setAttribute('position', points);
  g.morphAttributes.normal = g.morphAttributes.position.map((delta) => {
    for (let i = 0; i < rest.count; i++)
      points.setXYZ(
        i,
        rest.getX(i) + delta.getX(i),
        rest.getY(i) + delta.getY(i),
        rest.getZ(i) + delta.getZ(i)
      );
    temp.computeVertexNormals();
    const normals = temp.attributes.normal.clone();
    for (let i = 0; i < rest.count; i++)
      normals.setXYZ(
        i,
        normals.getX(i) - n.getX(i),
        normals.getY(i) - n.getY(i),
        normals.getZ(i) - n.getZ(i)
      );
    return normals;
  });
  temp.dispose();
}

// All tissue helpers are siblings of the primary digit chains. Offsets are
// in the palm's local frame, so wrist rotation and left-hand mirroring apply once.
export function createAnatomy(mesh: T.SkinnedMesh) {
  const { skeleton, morphTargetDictionary: targets, morphTargetInfluences: values } = mesh;
  if (!targets || !values) return null;
  const palm = skeleton.getBoneByName('hand')!;
  const inverse = skeleton.boneInverses[skeleton.bones.indexOf(palm)];
  const dorsal = new T.Vector3(0, 0, -1).transformDirection(inverse);
  const across = new T.Vector3(1, 0, 0).transformDirection(inverse);
  function support(name: string) {
    const bone = skeleton.getBoneByName(name)!;
    const rest = bone.position.clone();
    return (height: number, lateral = 0) =>
      bone.position.copy(rest).addScaledVector(dorsal, height).addScaledVector(across, lateral);
  }
  const web = support('thumb_web'),
    thenar = support('thenar'),
    outer = support('hypothenar');
  const digits = lanes.map((name, i) => ({
    metacarpal: support('palm_' + name),
    cap: support('cap_' + name),
    arch: [0.003, 0.011, 0.006, -0.005][i],
    tendon: targets['extensor_' + name],
    joint: targets['knuckle_' + name],
    flex: targets['flex_' + name],
    pip: targets['squeeze_' + name + '_02'],
    dip: targets['squeeze_' + name + '_03']
  }));
  const smooth = T.MathUtils.smoothstep;
  return {
    digit(f: number, curl: number, bend: number, distal: number, pose: Pose) {
      const load = pose.fingers[f];
      const spread = smooth(pose.wide, 0, 4);
      if (f === 0) {
        const open = 0.18 + 0.56 * spread + 0.26 * load;
        web(0.003 * open, -0.004 * open);
        thenar(-0.007 * load, 0.004 * (1 - spread));
        outer(-0.004 * pose.fingers[4], 0.004 * spread);
        if (targets.squeeze_thumb_03 !== undefined)
          values[targets.squeeze_thumb_03] = smooth(distal + 0.11 * load, 0, 0.32);
        values[targets.thumb_abduction] = open;
        values[targets.wrist_extension] = smooth(pose.lift + pose.breath * 0.4 + 0.18, 0, 1);
        return;
      }
      const d = digits[f - 1];
      const folded = smooth(bend, 0.1, 1.16);
      const base = smooth(curl, -0.12, 0.68);
      d.metacarpal(d.arch * (0.5 * folded + 0.5 * (1 - spread)));
      d.cap(0.004 * base + 0.002 * load);
      values[d.tendon] = 0.18 + 0.38 * (1 - base) + 0.27 * load + 0.17 * spread;
      values[d.joint] = 0.2 + 0.56 * base + 0.24 * load;
      values[d.flex] = folded;
      // A loaded joint compresses more than one merely passing through the same angle.
      if (d.pip !== undefined) values[d.pip] = smooth(bend + 0.16 * load, 0.08, 1.08);
      if (d.dip !== undefined) values[d.dip] = smooth(distal + 0.085 * load, 0.015, 0.5);
    }
  };
}
