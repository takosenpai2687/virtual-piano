// A voiced octave with a low white/white/black cluster. Local joint angles
// calibrated against the actual skinned pads and the two key heights.
const closeOctave = [
  [0.1986, 0.0721, 0.0056, 0.2116],
  [0.7215, 0.5849, 0.3023, -0.087],
  [0.6163, 0.2342, 0.3776, 0.0057],
  [0.4316, 0.3299, 0.9128, 0.3615],
  [-0.5755, 0.6022, 0.3409, 0.0834]
];

const staggeredTriad = [
  [-0.12, 0.1907, 0.2068, 0.0656],
  [-0.3464, -0.0418, 0.9039, 0.3445],
  [-0.2863, 0.1363, 0.6837, 0.2096],
  [-0.0981, -0.155, 1.0013, 0.379],
  [0.3184, 0.733, 0.6393, 0.214]
];

const fifth = [
  [0.1569, -0.0115, 0.1464, 0.1257],
  [0.011, -0.1259, 0.9206, 0.4066],
  [0.2994, 0.2024, 1.1701, 0.2299],
  [-0.0851, -0.2366, 0.8972, 0.3701],
  [-0.4973, 0.51, 0.2345, 0.2783]
];
const second = [
  [0.0336, 0.151, 0.1231, 0.0102],
  [0.3626, 0.3161, 0.433, 0.275],
  [0.2942, -0.0413, 0.7247, 0.4222],
  [0.499, 0.3532, 0.8474, 0.2045],
  [-0.527, 0.7158, 0.1887, 0.1197]
];
// Offsets are measured from the thumb in white-key widths, towards the pinky.
export const voicings = [
  {
    y: 3.1599,
    z: 2.2562,
    angle: -0.1304,
    wrist: -0.102,
    joints: closeOctave,
    offsets: [0, 1, 1.5, 4, 7],
    digits: [0, 1, 2, 3, 4],
    center: 3.4577,
    depth: 0.65,
    wide: 2
  },
  {
    y: 3.0947,
    z: 2.6797,
    angle: -0.0193,
    wrist: -0.0489,
    joints: staggeredTriad,
    offsets: [0, 2.5, 4],
    digits: [0, 2, 4],
    center: 1.8547,
    depth: 0.56,
    wide: 0
  },
  {
    y: 2.8716,
    z: 2.2188,
    angle: -0.2081,
    wrist: -0.0721,
    joints: fifth,
    offsets: [0, 3, 7],
    digits: [0, 2, 4],
    center: 3.539,
    depth: 0.4,
    wide: 0
  },
  {
    y: 3.1455,
    z: 2.4205,
    angle: -0.1517,
    wrist: -0.0896,
    joints: second,
    offsets: [0, 0.5, 3, 6],
    digits: [0, 1, 3, 4],
    center: 2.689,
    depth: 0.65,
    wide: 0
  },
  // Black-key octave. Land the side of the thumb just past the lip,
  // with the fifth finger deeper and the three idle fingers rounded.
  {
    blackThumb: true,
    y: 5.4182,
    z: 2.9357,
    angle: -0.3098,
    wrist: -0.058,
    joints: [
      [0.205, 0.0599, 0.0795, -0.0014],
      [-0.0678, 0.0585, 0.912, 0.3954],
      [-0.0518, -0.0945, 1.0031, 0.3822],
      [-0.1465, -0.0721, 0.8285, 0.3283],
      [-0.4508, 0.5494, 0.3448, 0.1313]
    ],
    offsets: [0, 7],
    digits: [0, 4],
    center: 3.887,
    depth: 1,
    wide: 2
  }
];
