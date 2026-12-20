"""Run from the repository root with Blender 5.3 in background mode."""
from pathlib import Path
from math import exp
import bpy
from mathutils import Vector, Quaternion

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
        return 0.0055 * ramp(n.y, 0.08, 0.81) * bell(z-pip.z, 0.030) * bell(x-pip.x, 0.039)

    corrective("extensor_"+finger, extensor)
    corrective("knuckle_"+finger, knuckle)
    corrective("flex_"+finger, middle_joint)

corrective("thumb_abduction", lambda x,y,z,n:
           0.007*ramp(n.y,0.08,0.75)*bell(x+0.104,0.059)*bell(z-1.036,0.068))
corrective("wrist_extension", lambda x,y,z,n:
           0.004*ramp(n.y,0.12,0.9)*bell(z-0.826,0.071)*bell(x-0.074,0.112))

# A second rest surface on the same skeleton. Contract cross sections about
# each phalanx, blending at joints. Keep the long axis and pad heights.
slim = hand.shape_key_add(name="female", from_mix=False)
axes = {}
for bone in rig.data.bones:
    if bone.name.endswith(("_01", "_02", "_03")):
        axes[bone.name] = (bone.head_local.copy(), (bone.tail_local-bone.head_local).normalized())
for v in mesh.vertices:
    x,y,z = v.co
    wrist = 1-ramp(z, 0.83, 1.17)
    palm = Vector((-(x-(0.073+0.06*(0.8-z)))*(0.054+0.105*wrist),
                   -y*(0.13+0.055*wrist), 0))
    delta = palm.copy()
    for g in v.groups:
        name = hand.vertex_groups[g.group].name
        if name not in axes:
            continue
        origin, axis = axes[name]
        offset = v.co-origin
        radial = offset-axis*offset.dot(axis)
        thumb = name.startswith("thumb")
        blend = ramp(-x, 0.045, 0.19) if thumb else ramp(z, 1.11, 1.24)
        # Preserve the underside at the distal pads, soften the dorsal contour.
        thin = -radial*(0.15 if thumb else 0.18)
        thin.y *= 0.72*ramp(radial.y, -0.026, 0.018)
        if not thumb:
            thin.z = 0
        delta += (thin-palm)*blend*g.weight
    slim.data[v.index].co += delta

# Compression in each joint frame. Carve the palmar flexion line, spread
# its displaced volume into two soft pads and support the collateral sides.
def joint_volume(finger, segment, width, strength):
    name = finger + segment
    bone = rig.data.bones[name]
    inv = bone.matrix_local.inverted()
    groups = {g.index for g in hand.vertex_groups if g.name.startswith(finger+"_0")}
    key = hand.shape_key_add(name="squeeze_"+name, from_mix=False)
    for v in mesh.vertices:
        influence = sum(g.weight for g in v.groups if g.group in groups)
        if influence < .1:
            continue
        x, u, palm = inv @ v.co
        if abs(u) > width*1.65:
            continue
        normal = inv.to_3x3() @ v.normal
        side = abs(normal.x)**2
        crease = u + .0035*(x/width)**2
        pads = .73*bell(crease+.017,.012)+.62*bell(crease-.016,.011)
        pinch = ramp(normal.z,.08,.74)*(pads-1.16*bell(crease,.008))
        bulge = .82*side*bell(u,.025)+.48*ramp(-normal.z,.20,.8)*bell(u,.024)
        offset = (pinch+bulge)*strength*influence*(1-ramp(abs(u),width,1.65*width))
        if abs(offset)>.00002:
            key.data[v.index].co += v.normal*offset

for i, finger in enumerate(FINGERS):
    scale = (.99,1,.93,.79)[i]
    joint_volume(finger,"_02",.041*scale,.0049*scale)
    joint_volume(finger,"_03",.033*scale,.0029*scale)
joint_volume("thumb","_03",.041,.0035)

# Reference pose in local bone coordinates, exported for the real-time solver.
# Each row is spread, knuckle, middle and distal rotation in radians.
octave = [
    (.11,-.023,.0795,-.0014),
    (-.09,.18,.28,.09),
    (-.020,.11,.31,.11),
    (-.014,.084,.278,.128),
    (-.374,.383,.172,.1313)
]
roll = [0.,.12,.19,.31,.27]
hand['octaveRoll'] = roll
hand['openOctave'] = [v for row in octave for v in row]

# UV splits are separate vertices but must have identical motion, including
# the thumb web under abduction. Otherwise pinholes open along the seam.
seams = {}
for v in mesh.vertices:
    seam = seams.setdefault(tuple(v.co), v.index)
    if seam == v.index:
        continue
    for key in mesh.shape_keys.key_blocks:
        key.data[v.index].co = key.data[seam].co
    for group in [g.group for g in v.groups]:
        hand.vertex_groups[group].remove([v.index])
    for group in mesh.vertices[seam].groups:
        hand.vertex_groups[group.group].add([v.index], group.weight, 'REPLACE')
for key in mesh.shape_keys.key_blocks:
    key.value = 0

# Pack the two source UDIM columns into one runtime atlas.
for loop in mesh.uv_layers.active.data:
    loop.uv.x = (loop.uv.x-2)*.5

# Keep identical indices for the CPU scanner and the skinned surfaces.
hand.select_set(True)
bpy.context.view_layer.objects.active = hand
bpy.context.preferences.filepaths.save_version = 0

bpy.ops.export_scene.gltf(filepath=str(ROOT / "public/pianist.glb"), export_format='GLB',
                          use_selection=True, export_animations=False, export_morph=True, export_extras=True,
                          export_normals=False, export_morph_normal=False, export_try_sparse_sk=True)

import sys
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "scripts"))
from hand_maps import bake_material, bake_relief
bake_relief(ROOT, heads)
for style, key in (("male", basis), ("female", slim)):
    hand.data.materials.append(bake_material(ROOT, mesh, key, style, heads))
# Store an editable pose asset without changing the GLB rest transform.
for finger, (splay, base, middle, tip), twist in zip(("thumb",)+FINGERS, octave,roll):
    for j, angle in enumerate((base, middle, tip), 1):
        bone = rig.pose.bones[finger+"_%02d"%j]
        bone.rotation_mode = 'QUATERNION'
        bone.rotation_quaternion = Quaternion((0,0,1),splay if j==1 else 0) @ Quaternion((1,0,0),angle)
        if j==1:
            bone.rotation_quaternion = bone.rotation_quaternion @ Quaternion((0,1,0),twist)
        bone.keyframe_insert(data_path="rotation_quaternion",frame=1,group=finger)
pose = rig.animation_data.action
pose.name = "Relaxed black-key octave"
pose.asset_mark()
pose.use_fake_user = True
rig.animation_data_clear()
for bone in rig.pose.bones:
    bone.rotation_quaternion = Quaternion()
bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "assets/hand/pianist.blend"), compress=True)
