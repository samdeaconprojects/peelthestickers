// src/components/PuzzleSVGs/megaminxFaces.js
//
// Megaminx sticker model, ported from the p5 sketch.
//
// faces[faceIndex][stickerIndex], 12 faces x 11 stickers. Sticker 0 is the
// centre, odd stickers (1,3,5,7,9) are edges and even ones (2,4,...,10) are
// corners, going round the face (edge 2i+1 sits between corners 2i and 2i+2,
// with corner 0 meaning corner 10).
//
// Faces: 0 U white, 1 F green, 2 R red, 3 BR blue, 4 BL yellow, 5 L purple
// (the five faces round U, in order), 6 light blue, 7 cream, 8 pink, 9 lime,
// 10 orange, 11 D gray.
//
// Moves are WCA (Pochmann) notation: R++ / R-- turn everything except the L
// face two fifths, D++ / D-- turn everything except the U face two fifths,
// U / U' turn the U face one fifth.

export const MEGAMINX_FACE_NAMES = [
  "white",
  "green",
  "red",
  "blue",
  "yellow",
  "purple",
  "lightblue",
  "cream",
  "pink",
  "lime",
  "orange",
  "gray",
];

// Cycle the values at the given [face, sticker] slots: each slot takes the
// value of the slot after it (the last takes the first's).
function cycle(faces, slots) {
  const first = faces[slots[0][0]][slots[0][1]];
  for (let i = 0; i < slots.length - 1; i++) {
    const [f, s] = slots[i];
    const [nf, ns] = slots[i + 1];
    faces[f][s] = faces[nf][ns];
  }
  const [lf, ls] = slots[slots.length - 1];
  faces[lf][ls] = first;
}

// Build cycles from p5-style rows: faces listed once, sticker index per face.
const ring = (faceList, stickers) => faceList.map((f, i) => [f, stickers[i]]);

// One fifth of the "R" move (everything but L turns; face 8 is opposite L).
// Each entry is the two five-cycles the p5 sketch swaps as one ten-slot
// rotation, split back into its two independent five-cycles.
const R_UPPER = [0, 1, 6, 10, 4];
const R_LOWER = [2, 7, 11, 9, 3];
const R_CYCLES = [
  // centres
  [ring(R_UPPER, [0, 0, 0, 0, 0]), ring(R_LOWER, [0, 0, 0, 0, 0])],
  // edges
  [ring(R_UPPER, [1, 1, 7, 9, 5]), ring(R_LOWER, [1, 5, 1, 9, 3])],
  [ring(R_UPPER, [3, 3, 9, 1, 7]), ring(R_LOWER, [3, 7, 3, 1, 5])],
  [ring(R_UPPER, [5, 5, 1, 3, 9]), ring(R_LOWER, [5, 9, 5, 3, 7])],
  [ring(R_UPPER, [7, 7, 3, 5, 1]), ring(R_LOWER, [7, 1, 7, 5, 9])],
  [ring(R_LOWER, [9, 3, 9, 7, 1])],
  // corners
  [ring(R_UPPER, [2, 2, 8, 10, 6]), ring(R_LOWER, [2, 6, 2, 10, 4])],
  [ring(R_UPPER, [4, 4, 10, 2, 8]), ring(R_LOWER, [4, 8, 4, 2, 6])],
  [ring(R_UPPER, [6, 6, 2, 4, 10]), ring(R_LOWER, [6, 10, 6, 4, 8])],
  [ring(R_LOWER, [10, 4, 10, 8, 2])],
  [ring(R_LOWER, [8, 2, 8, 6, 10])],
].flat();

function turnR(faces) {
  R_CYCLES.forEach((c) => cycle(faces, c));
  // face 8 (opposite L) turns in place
  const f = faces[8];
  const old = f.slice();
  for (let i = 1; i <= 10; i++) f[i] = old[((i - 3 + 10) % 10) + 1];
}

// One fifth of the "D" move (everything but U turns).
const D_SIDE_STICKERS = [9, 0, 3, 4, 5, 6, 7, 8];

function turnD(faces) {
  // the side faces round U lose their U-layer stickers (10, 1, 2)
  D_SIDE_STICKERS.forEach((s) => cycle(faces, ring([1, 2, 3, 4, 5], Array(5).fill(s))));
  // the lower ring of faces moves whole
  for (let s = 0; s < 11; s++) cycle(faces, ring([6, 7, 8, 9, 10], Array(5).fill(s)));
  // D face turns in place
  const f = faces[11];
  const old = f.slice();
  for (let i = 1; i <= 10; i++) f[i] = old[((i + 1) % 10) + 1];
}

function turnU(faces, prime) {
  const u = faces[0];
  const old = u.slice();
  for (let i = 1; i <= 10; i++) {
    const from = prime ? ((i + 1) % 10) + 1 : ((i - 3 + 10) % 10) + 1;
    u[i] = old[from];
  }
  const sides = prime ? [1, 5, 4, 3, 2] : [1, 2, 3, 4, 5];
  [10, 1, 2].forEach((s) => cycle(faces, ring(sides, Array(5).fill(s))));
}

export function parseMegaminxMove(token) {
  const m = /^([RDU])(\+\+|--|')?$/.exec(String(token || "").trim());
  if (!m) return null;
  const [, face, mod = ""] = m;
  if (face === "U") return mod === "++" || mod === "--" ? null : { face, prime: mod === "'" };
  if (mod !== "++" && mod !== "--") return null;
  return { face, plus: mod === "++" };
}

export function applyMegaminxMove(faces, move) {
  if (move.face === "U") {
    turnU(faces, move.prime);
  } else if (move.face === "R") {
    // the p5 R() step turns the R++ way: ++ = 2 fifths, -- = 3 fifths
    const times = move.plus ? 2 : 3;
    for (let i = 0; i < times; i++) turnR(faces);
  } else if (move.face === "D") {
    // the p5 D() step turns the D-- way: -- = 2 fifths, ++ = 3 fifths
    const times = move.plus ? 3 : 2;
    for (let i = 0; i < times; i++) turnD(faces);
  }
  return faces;
}

export function solvedMegaminxFaces() {
  return MEGAMINX_FACE_NAMES.map((color) => Array(11).fill(color));
}

export function getMegaminxFaces(scramble) {
  const faces = solvedMegaminxFaces();
  String(scramble || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .forEach((token) => {
      const move = parseMegaminxMove(token);
      if (move) applyMegaminxMove(faces, move);
    });
  return faces;
}
