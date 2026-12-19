"""Run from the repository root with Blender 5.3 in background mode."""
from pathlib import Path
from math import exp
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets/hand/base.glb"
FINGERS = ("index", "middle", "ring", "pinky")
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(SOURCE), merge_vertices=False, bone_heuristic="BLENDER")
hand = bpy.data.objects["hand_mesh"]
rig = bpy.data.objects["rig"]
mesh = hand.data
assert len(mesh.vertices) == 15655
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = rig
rig.select_set(True)

# Import in Blender axes: X across the palm, Z towards the fingertips,
# positive Y towards the dorsum. Keep the calibrated digital chains intact.
heads = {b.name: b.head_local.copy() for b in rig.data.bones}
bpy.ops.object.mode_set(mode='EDIT')
bones = rig.data.edit_bones
supports = {}


def support(name, head, tail):
    bone = bones.new(name)
    bone.parent = bones["hand"]
    bone.head = head
    bone.tail = tail
    supports[name] = hand.vertex_groups.new(name=name)


for i, finger in enumerate(FINGERS):
    mcp = heads[finger + "_01"]
    support("palm_" + finger, (0.012 + i * 0.039, 0, 0.84), mcp)
    support("cap_" + finger, mcp, mcp + Vector((0, 0, 0.043)))
support("thenar", (0.012, -0.06, 0.84), (-0.104, -0.12, 0.99))
support("hypothenar", (0.119, -0.06, 0.86), (0.168, -0.07, 1.11))
support("thumb_web", (-0.057, -0.04, 0.98), (-0.124, -0.05, 1.084))
bpy.ops.object.mode_set(mode='OBJECT')


def bell(x, spread):
    return exp(-(x / spread) ** 2)


def ramp(x, lo, hi):
    u = max(0, min(1, (x - lo) / (hi - lo)))
    return u*u*(3-2*u)


def lane(i, z):
    joint = heads[FINGERS[i] + "_01"]
    u = (z - 0.84) / (joint.z - 0.84)
    return (0.012 + i * 0.039) * (1 - u) + joint.x * u


# Share part of the wrist weight with nearby soft tissue controls. Never
# remove an existing digit influence or exceed glTF's four-weight budget.
wrist = hand.vertex_groups['hand']
for v in mesh.vertices:
    x, y, z = v.co
    if not 0.8 < z < 1.225 or len(v.groups) >= 4:
        continue
    w = next((g.weight for g in v.groups if g.group == wrist.index), 0)
    if w < 0.08:
        continue
    dorsal = ramp(v.normal.y, -0.05, 0.77)
    fields = {}
    for i, finger in enumerate(FINGERS):
        dx = x - lane(i, z)
        dz = z - heads[finger + '_01'].z
        fields["palm_"+finger] = dorsal * 0.64 * bell(dx, 0.057) * bell(dz+0.108, 0.138)
        fields["cap_"+finger] = dorsal * 0.64 * bell(dx, 0.043) * bell(dz, 0.045)
    fields["thenar"] = 0.63 * bell(x+0.047, 0.083) * bell(z-0.94, 0.09) * ramp(-y, 0.03, 0.115)
    fields["hypothenar"] = 0.58 * bell(x-0.15, 0.062) * bell(z-1, 0.128) * ramp(-y, 0.01, 0.084)
    fields["thumb_web"] = 0.59 * bell(x+0.108, 0.053) * bell(z-1.03, 0.07)
    chosen = sorted(fields.items(), key=lambda item: -item[1])[:4-len(v.groups)]
    chosen = [(k, a) for k, a in chosen if a > 0.006]
    total = sum(a for k, a in chosen)
    if not total:
        continue
    scale = w * min(1, 0.78/total)
    wrist.add([v.index], w - total * scale, 'REPLACE')
    for key, a in chosen:
        supports[key].add([v.index], a * scale, 'REPLACE')

# Neutral transverse arch. Bake it once, before deriving corrective normals.
for v in mesh.vertices:
    x, y, z = v.co
    v.co.y += 0.032 * bell(x-0.01, 0.135) * bell(z-1.1, 0.115)
mesh.update()
basis = hand.shape_key_add(name="Basis", from_mix=False)


def corrective(name, field):
    key = hand.shape_key_add(name=name, from_mix=False)
    for v in mesh.vertices:
        x, y, z = v.co
        if z < 0.72:
            continue
        offset = field(x, y, z, v.normal)
        if abs(offset) > 0.000025:
            key.data[v.index].co += v.normal * offset


for i, finger in enumerate(FINGERS):
    mcp, pip = heads[finger+"_01"], heads[finger+"_02"]

    def extensor(x, y, z, n):
        u = ramp(z, 0.815, 1.055) * (1-ramp(z, mcp.z-0.025, mcp.z+0.05))
        dx = x - lane(i, z)
        return ramp(n.y, 0.25, 0.88) * u * (0.008*bell(dx, 0.016) - 0.0017*bell(dx, 0.039))

    def knuckle(x, y, z, n):
        dx, dz = x-lane(i, z), z-mcp.z
        return ramp(n.y, 0.1, 0.84) * bell(dx, 0.035) * (
            0.009*bell(dz-0.004, 0.033) - 0.0025*bell(dz+0.048, 0.018))

    def middle_joint(x, y, z, n):
        return 0.0045 * ramp(n.y, 0.08, 0.81) * bell(z-pip.z, 0.024) * bell(x-pip.x, 0.039)

    corrective("extensor_"+finger, extensor)
    corrective("knuckle_"+finger, knuckle)
    corrective("flex_"+finger, middle_joint)

corrective("thumb_abduction", lambda x,y,z,n:
           0.007*ramp(n.y,0.08,0.75)*bell(x+0.104,0.059)*bell(z-1.036,0.068))
corrective("wrist_extension", lambda x,y,z,n:
           0.004*ramp(n.y,0.12,0.9)*bell(z-0.826,0.071)*bell(x-0.074,0.112))

# Keep identical indices for the CPU scanner and the skinned surfaces.
hand.select_set(True)
bpy.context.view_layer.objects.active = hand
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "assets/hand/pianist.blend"), compress=True)
bpy.ops.export_scene.gltf(filepath=str(ROOT / "public/pianist.glb"), export_format='GLB',
                          use_selection=True, export_animations=False, export_morph=True,
                          export_normals=False, export_morph_normal=False, export_try_sparse_sk=True)
