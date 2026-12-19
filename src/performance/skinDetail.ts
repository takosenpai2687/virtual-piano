import * as T from 'three';

// A bind-space projection prevents sliding under skinning. Red and green
// encode separate dorsal vein patterns. Blue encodes joint folds.
export function skinDetail(mesh: T.SkinnedMesh) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.fillRect(0, 0, 1024, 1024);
  ctx.setTransform(1024 / 0.64, 0, 0, -1024 / 0.86, (1024 * 0.36) / 0.64, (1024 * 1.56) / 0.86);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  function vein(path: string, width = 1) {
    const line = new Path2D(path);
    for (const radius of [1, 0.74, 0.52, 0.34, 0.19]) {
      ctx.lineWidth = 0.027 * radius * width;
      ctx.globalAlpha = 0.15 * width;
      ctx.stroke(line);
    }
  }
  ctx.strokeStyle = '#f00';
  vein('M.135 .74 Q.094 .833 .103 .896 T.074 1.01 Q.055 1.029 .05 1.095');
  vein('M.089 .984 C.117 1.022 .106 1.043 .129 1.124', 0.74);
  vein('M-.01 .797 C.002 .891 -.052 .937 -.026 .993 S-.055 1.058 -.063 1.115', 0.84);
  vein('M-.022 1.013 Q.005 1.061 .063 1.024', 0.55);
  vein('M.051 1.075 Q.011 1.083 .015 1.14', 0.48);
  vein('M-.035 .954 Q-.071 .959 -.089 1.011', 0.46);
  ctx.strokeStyle = '#0f0';
  vein('M.019 .724 C.048 .82 -.018 .94 .013 .986 Q.034 1.019 .019 1.103');
  vein('M.01 .98 C-.015 .993 -.041 .989 -.061 1.091', 0.7);
  vein('M.17 .748 C.107 .845 .147 .916 .114 .969 S.079 1.036 .111 1.124', 0.94);
  vein('M.093 1.039 C.056 1.015 .05 1.051 .024 1.024', 0.63);

  vein('M.125 .94 Q.161 .983 .149 1.065', 0.52);
  vein('M.026 1.052 Q-.009 1.093 -.008 1.12', 0.42);
  const s = mesh.skeleton;
  const joint = (name: string) =>
    new T.Vector3().setFromMatrixPosition(
      s.boneInverses[s.bones.indexOf(s.getBoneByName(name)!)].clone().invert()
    );
  const joints: T.Vector3[] = [];
  for (const [finger, name] of ['thumb', 'index', 'middle', 'ring', 'pinky'].entries()) {
    const chain = ['_01', '_02', '_03'].map((id) => joint(name + id));
    chain.forEach((center, j) => {
      if (!finger && !j) return;
      joints.push(center);
      const start = chain[Math.max(0, j - 1)],
        end = chain[Math.min(2, j + 1)];
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.rotate(Math.atan2(start.x - end.x, end.y - start.y));
      const span = [0.033, 0.029, 0.024][j] * (finger === 4 ? 0.83 : 1);
      for (let i = -2; i <= 2; i++) {
        const y = 0.0053 * i + 0.0014 * Math.cos(finger * 4 + j * 2 + i);
        const wobble = Math.sin(finger * 37 + j * 5 + i * 3);
        const shift = 0.005 * Math.sin(i * 2 + j * 3 + finger);
        const w = span * (0.88 - 0.11 * Math.abs(i) + 0.1 * wobble);
        ctx.beginPath();
        ctx.moveTo(shift - w, y + 0.003 * wobble);
        ctx.bezierCurveTo(-w * 0.4, y - 0.004, w * 0.45, y + 0.004 * wobble, w + shift, y + 0.003);
        const gradient = ctx.createLinearGradient(shift - w, 0, shift + w, 0);
        gradient.addColorStop(0, '#00f0');
        gradient.addColorStop(0.29, '#00f');
        gradient.addColorStop(0.6 + 0.12 * wobble, '#00fc');
        gradient.addColorStop(1, '#00f0');
        ctx.strokeStyle = gradient;
        ctx.lineWidth = 0.0019 - 0.00036 * Math.abs(i);
        ctx.globalAlpha = (0.76 - 0.21 * Math.abs(i)) * (j === 0 ? 0.68 : 1);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
  const map = new T.CanvasTexture(canvas);
  map.anisotropy = 4;
  const { position } = mesh.geometry.attributes;
  // Approximate optical thickness along the rest-pose palm normal.
  // Expand each sample into adjacent bins to cover the sparse forearm.
  const lo = new Float32Array(128 * 128).fill(Infinity);
  const hi = new Float32Array(lo.length).fill(-Infinity);
  const cells = new Int32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const u = Math.round((position.getX(i) + 0.4) * 120);
    const v = Math.round((position.getY(i) - 0.65) * 120);
    if (u < 2 || u >= 126 || v < 2 || v >= 126) continue;
    const cell = (cells[i] = u + v * 128);
    const z = position.getZ(i);
    for (let y = -2; y <= 2; y++)
      for (let x = -2; x <= 2; x++) {
        const k = cell + y * 128 + x;
        lo[k] = Math.min(lo[k], z);
        hi[k] = Math.max(hi[k], z);
      }
  }
  const transmission = new Float32Array(position.count);
  const warmth = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const cell = cells[i];
    if (cell) transmission[i] = 1 - T.MathUtils.smoothstep(hi[cell] - lo[cell], 0.025, 0.115);
    let d = Infinity;
    for (const joint of joints) {
      d = Math.min(d, (position.getX(i) - joint.x) ** 2 + (position.getY(i) - joint.y) ** 2);
    }
    warmth[i] = Math.exp(-d / 0.0016);
  }
  mesh.geometry.setAttribute('aTransmission', new T.BufferAttribute(transmission, 1));
  mesh.geometry.setAttribute('aWarmth', new T.BufferAttribute(warmth, 1));
  return map;
}
