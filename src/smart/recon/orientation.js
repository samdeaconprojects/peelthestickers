// src/smart/recon/orientation.js
//
// Gyro orientation for reconstructions. A smart cube with a gyro reports the
// orientation of its core (the part the centres hang on). The solver's hands
// stay put, so the core turning relative to the start of the solve is exactly
// a whole-cube rotation, a slice (M/E/S carry the centres) or a wide turn — the
// things the move list alone can only guess at.
//
// Quaternions here are in the cube frame (x = R, y = U, z = F), rotating
// cube-frame vectors to the world, the same convention the live 3D view uses.

const NORMAL = {
  U: [0, 1, 0],
  R: [1, 0, 0],
  F: [0, 0, 1],
  D: [0, -1, 0],
  L: [-1, 0, 0],
  B: [0, 0, -1],
};
const FACE_LIST = "URFDLB".split("");

/** Provider orientation (gan-web-bluetooth / MoYu: +X red, +Y blue, +Z white) -> cube frame. */
export function providerToCubeFrame(q) {
  return { x: q.x, y: q.z, z: -q.y, w: q.w };
}

export function normalizeQuat(q) {
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

export const conjQuat = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

export function mulQuat(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export function quatMatrix(q) {
  const { x, y, z, w } = normalizeQuat(q);
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

/** Rotation matrix -> unit quaternion. */
export function matrixQuat(m) {
  const tr = m[0][0] + m[1][1] + m[2][2];
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = { w: s / 4, x: (m[2][1] - m[1][2]) / s, y: (m[0][2] - m[2][0]) / s, z: (m[1][0] - m[0][1]) / s };
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    q = { w: (m[2][1] - m[1][2]) / s, x: s / 4, y: (m[0][1] + m[1][0]) / s, z: (m[0][2] + m[2][0]) / s };
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    q = { w: (m[0][2] - m[2][0]) / s, x: (m[0][1] + m[1][0]) / s, y: s / 4, z: (m[1][2] + m[2][1]) / s };
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    q = { w: (m[1][0] - m[0][1]) / s, x: (m[0][2] + m[2][0]) / s, y: (m[1][2] + m[2][1]) / s, z: s / 4 };
  }
  return normalizeQuat(q);
}

const apply = (m, v) => [0, 1, 2].map((i) => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]);

function faceOfVector(v) {
  let best = null;
  let bestDot = -Infinity;
  for (const f of FACE_LIST) {
    const n = NORMAL[f];
    const d = n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
    if (d > bestDot) {
      bestDot = d;
      best = f;
    }
  }
  return best;
}

// The 24 whole-cube rotations as matrices, each with its face map
// (face -> the face whose place it takes).
const ROTATIONS = (() => {
  const out = [];
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const ex of axes) {
    for (const ey of axes) {
      if (ex[0] * ey[0] + ex[1] * ey[1] + ex[2] * ey[2] !== 0) continue;
      const ez = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]];
      const m = [0, 1, 2].map((i) => [ex[i], ey[i], ez[i]]);
      const map = {};
      for (const f of FACE_LIST) map[f] = faceOfVector(apply(m, NORMAL[f]));
      out.push({ m, map });
    }
  }
  return out;
})();
const IDENTITY = ROTATIONS.findIndex((r) => FACE_LIST.every((f) => r.map[f] === f));

const similarity = (a, b) => {
  let s = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += a[i][j] * b[i][j];
  return s; // trace(a^T b) = 1 + 2 cos(angle between them)
};

// Hold on to the current snapped rotation until the reading is this far from
// it: a tilt to look at a face (or a slice caught half way) doesn't count.
const KEEP_COS = 1 + 2 * Math.cos((58 * Math.PI) / 180);

function asQuat(q) {
  if (!q) return null;
  const v = Array.isArray(q) ? { w: q[0], x: q[1], y: q[2], z: q[3] } : q;
  if (![v.w, v.x, v.y, v.z].every(Number.isFinite)) return null;
  if (Math.hypot(v.w, v.x, v.y, v.z) < 0.5) return null;
  return normalizeQuat(v);
}

/**
 * Per-move rotation of the core since the first move, snapped to whole-cube
 * rotations: maps[i][f] = the face that cube-frame face f now points where
 * that face pointed at the first move. Null without (enough) gyro data.
 *
 * @param moves  [{ q }] with q a cube-frame quaternion ({w,x,y,z} or [w,x,y,z])
 */
export function gyroTrack(moves) {
  const list = Array.isArray(moves) ? moves : [];
  if (list.length < 2) return null;
  const qs = list.map((m) => asQuat(m?.q));
  const have = qs.filter(Boolean).length;
  if (have < Math.max(2, Math.ceil(list.length * 0.7))) return null;
  // A reading that never changes is a gyro that stopped reporting.
  const firstQ = qs.find(Boolean);
  if (qs.every((q) => !q || (q.w === firstQ.w && q.x === firstQ.x && q.y === firstQ.y && q.z === firstQ.z))) {
    return null;
  }
  for (let i = 1; i < qs.length; i++) if (!qs[i] && qs[i - 1]) qs[i] = qs[i - 1];
  for (let i = qs.length - 2; i >= 0; i--) if (!qs[i] && qs[i + 1]) qs[i] = qs[i + 1];

  const inv0 = conjQuat(qs[0]);
  const out = [];
  let cur = IDENTITY;
  for (const q of qs) {
    const m = quatMatrix(mulQuat(inv0, q));
    if (similarity(ROTATIONS[cur].m, m) < KEEP_COS) {
      let best = cur;
      let bestScore = -Infinity;
      ROTATIONS.forEach((r, k) => {
        const s = similarity(r.m, m);
        if (s > bestScore) {
          bestScore = s;
          best = k;
        }
      });
      cur = best;
    }
    out.push(ROTATIONS[cur].map);
  }
  return out;
}

/** Whole-cube rotation (as a face map) -> body->world quaternion. For tests and tools. */
export function quatForFaceMap(map) {
  const m = [0, 1, 2].map((i) => [NORMAL[map.R][i], NORMAL[map.U][i], NORMAL[map.F][i]]);
  return matrixQuat(m);
}
