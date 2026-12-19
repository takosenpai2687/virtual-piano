# Pianist asset

This local prototype builds on [Pablo Mesquida's rigged hand](https://github.com/PabloMesquida/the-hand/blob/main/static/hand.glb). The author credits Blender Studio Human Base Meshes (CC0) for the underlying geometry. No separate redistribution license was found for the modified rig. Clear those rights or replace the asset before publishing.

## Rebuild and verify

The original input is `assets/hand/base.glb`. The browser and the planning worker load only `public/pianist.glb`. Normal app builds do not require Blender.

From the repository root, run the following with Blender 5.3 and Node 24 or later. The Blender command **overwrites** both `assets/hand/pianist.blend` and `public/pianist.glb`. Save any manual edits separately first.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 -P scripts/build-hand.py
node scripts/check-anatomy.mjs
node scripts/check-hands.mjs
npm run build
```

Open `assets/hand/pianist.blend` and inspect the shape keys on `hand_mesh`. The neutral transverse arch is baked into the basis. Preserve the 15,655 vertices and their order because the fast contact pass samples every fourth vertex. The GLB omits split normals. Three.js reconstructs smooth normals and relative normal deltas once on the shared geometry.

## Deformation and appearance

- The original 17 bones drive the wrist and fingers. Eleven additional weighted helpers shape the four metacarpal regions, four knuckles, thenar and hypothenar pads, and thumb web.
- Fourteen relative shapes describe four extensor tendons, four knuckles, four middle finger joints, thumb abduction and wrist extension. `src/performance/anatomy.ts` drives the two hands independently from joint angles, key pressure, span and wrist motion. This approximates changes in soft tissue without simulating individual muscle forces.
- `src/performance/contact.ts` applies the same relative deltas before linear blend skinning. The fast and full scans reuse the deformed positions until the weights change. The anatomy test compares each vertex against Three.js at several poses and after seeking backwards.
- The browser supplies the final material. The 1024² detail map in `skinDetail.ts` projects two vein patterns and joint folds in the rest pose. Wrinkle contrast responds to skinning. Veins affect color and normals only. `rig.ts` adds pore roughness, warm shading and nail masks measured in each distal bone's local frame.
- For visual comparisons, use Unravel at 109.091 s for the right thumb on B♭ and 117.500 s for a five-note right-hand chord. Keep the camera, lighting and planner mode the same between renders.
