// src/smart/recon/display.js
//
// Cube-frame quarter turns -> readable notation, the way a human would write
// the solve down:
//   * held orientation: moves are relabelled through a rotation (e.g. z2 so
//     the cross is on D),
//   * R R -> R2 when the two turns come in quick succession,
//   * opposite faces turned together in opposite directions -> slice move:
//     a smart cube reports a physical M as R L' (it measures against its
//     centres, which the M slice carries). After a slice the centres have moved,
//     so later moves are relabelled through the new orientation.
//
// What the cube reports doesn't say for sure how it was held. A slice can come
// in as two turns far apart with a wobble between them (L, U U', R'), a wide
// turn (r) comes in as a single L, and a rotation isn't reported at all. Get
// one of those wrong and every later move is relabelled wrongly, so the whole
// rest of the solve reads as F and D turns. So the hold is searched for rather
// than tracked: each group of turns can be read several ways, each way leaves
// the cube held differently, and the cheapest reading of the whole solve wins.
// What makes a reading cheap:
//   * natural moves (R/U over B/D, no needless rotations),
//   * anchors: a CFOP step ends with the cross face on the bottom (the cube
//     can't tell, but the solver did hold it that way),
//   * the gyro, when the cube has one: it measures the core's orientation, so
//     it sees rotations, slices and wide turns directly.

import { SOLVED, CENTERS, applyMove, applyAlg, allOrientations, centerOf, formatToken } from "./cube3";

// Two turns of the same face this close together are one double turn.
const DOUBLE_GAP_MS = 260;
// Opposite faces this close together are one slice (or simultaneous) turn.
const SLICE_GAP_MS = 120;
// ...and up to this far apart (with only wobbles between) maybe a slice.
const LOOSE_SLICE_MS = 450;

const AXIS = { R: "x", L: "x", U: "y", D: "y", F: "z", B: "z" };
const POSITIVE = { x: "R", y: "U", z: "F" };
const NEGATIVE = { x: "L", y: "D", z: "B" };
const OPP = { U: "D", D: "U", R: "L", L: "R", F: "B", B: "F" };
// Slice name and direction for "positive face a, negative face -a", and the
// rotation the centres undergo (see file header):
//   R L' = M  (centres x'),  U D' = E  (centres y'),  F B' = S'  (centres z')
const SLICE = {
  x: { name: "M", sign: 1, rot: "x" },
  y: { name: "E", sign: 1, rot: "y" },
  z: { name: "S", sign: -1, rot: "z" },
};

const mod4 = (n) => ((n % 4) + 4) % 4;

// ---- holds ----------------------------------------------------------------------
// A hold is the 54-char state of a solved cube turned by the rotation, so its
// centres say where each cube-frame face is held: the centre on display face p
// is the cube-frame face sitting there.

// Only 24 holds exist, so everything about them is memoised by their string.
const keyMemo = new Map();
function holdKey(centres) {
  let k = keyMemo.get(centres);
  if (k === undefined) {
    k = CENTERS.map((i) => centres[i]).join("");
    keyMemo.set(centres, k);
  }
  return k;
}

const ORIENTS = (() => {
  const byKey = new Map();
  for (const alg of allOrientations()) {
    const centres = applyAlg(SOLVED, alg);
    byKey.set(holdKey(centres), { alg, centres });
  }
  return byKey;
})();

/** Hold whose display face p shows cube-frame face key[p] ("URFDLB" order). */
export function holdForKey(key) {
  return ORIENTS.get(key)?.centres ?? null;
}

const dispMemo = new Map();
/** Display face that cube-frame face `face` is held on. */
export function displayFaceOf(centres, face) {
  let d = dispMemo.get(centres);
  if (!d) {
    d = {};
    for (const f of "URFDLB") d[centerOf(centres, f)] = f;
    dispMemo.set(centres, d);
  }
  return d[face] || face;
}

const rotateMemo = new Map();
function rotateHold(centres, base, amount) {
  const a = mod4(amount);
  if (!a) return centres;
  const k = `${holdKey(centres)}${base}${a}`;
  let out = rotateMemo.get(k);
  if (!out) {
    out = applyMove(centres, { base, amount: a });
    rotateMemo.set(k, out);
  }
  return out;
}

const turnMemo = new Map();
function turnHold(centres, alg) {
  if (!alg) return centres;
  const k = `${holdKey(centres)}|${alg}`;
  let out = turnMemo.get(k);
  if (!out) {
    out = applyAlg(centres, alg);
    turnMemo.set(k, out);
  }
  return out;
}

// Shortest rotation tokens taking hold `from` to hold `to`.
const ROT_ALGS = allOrientations().sort((a, b) => (a ? a.split(" ").length : 0) - (b ? b.split(" ").length : 0));
const betweenMemo = new Map();
function rotationBetween(from, to) {
  const k = holdKey(from) + holdKey(to);
  if (betweenMemo.has(k)) return betweenMemo.get(k);
  let found = null;
  for (const alg of ROT_ALGS) {
    if (holdKey(turnHold(from, alg)) === holdKey(to)) {
      found = alg;
      break;
    }
  }
  betweenMemo.set(k, found);
  return found;
}

class Frame {
  constructor(rotation) {
    this.centres = rotation ? applyAlg(SOLVED, rotation) : SOLVED;
  }

  // Where the centre of cube-frame face `face` currently sits.
  displayFace(face) {
    return displayFaceOf(this.centres, face);
  }
}

// ---- costs ----------------------------------------------------------------------

// Back-face turns are rare on purpose: a run of them means the solver turned
// the cube (y) first. Left-hand and front turns cost a little so that, between
// otherwise equal holds, the R/U form wins — but a genuine L U L' insert never
// outweighs the cost of a rotation.
const AWKWARD = { B: 3, D: 1, L: 0.5, F: 0.25 };
const ROTATION_COST = 2.5;
// Turning the cube some other way than about U: only when nothing else explains
// the moves (or the gyro saw it).
const OTHER_ROTATION_COST = 6;
// Wide turns: r is everyday last-layer notation, the rest are rare, and before
// the last layer they're only worth it when nothing else keeps the cross down.
// (In F2L a lone L insert must never turn into r F r'.)
const WIDE_COST = {
  cross: { r: 3, l: 3, f: 4, u: 4, d: 4, b: 4 },
  f2l: { r: 1.5, l: 2, f: 3, u: 4, d: 4, b: 4 },
  ll: { r: 0.4, l: 0.8, f: 2, u: 3, d: 3, b: 3.5 },
};
// Reading two turns that came apart as one slice (in the cross, R and L' a
// moment apart are usually just two turns).
const LOOSE_SLICE_COST = { cross: 2, f2l: 1, ll: 0.6 };
const WOBBLE_COST = 0.5;
// A step that should end with the cross face down but doesn't.
const ANCHOR_COST = 12;
// Gyro: the hold disagrees with the measured orientation (per group of turns),
// and a rotation the gyro asks for in the middle of a step.
const GYRO_COST = 4;
const GYRO_ROTATION_COST = 3;

function awkwardness(tokens) {
  let score = 0;
  for (const t of tokens) if (!t.rotation) score += AWKWARD[t.text[0]] || 0;
  return score;
}

function rotationCost(alg) {
  if (!alg) return 0;
  const parts = alg.split(" ");
  if (parts.length === 1 && parts[0][0] === "y") return parts[0] === "y2" ? ROTATION_COST * 1.4 : ROTATION_COST;
  return OTHER_ROTATION_COST * parts.length;
}

const rotationTokens = (alg, t) =>
  alg ? alg.split(" ").map((text) => ({ text, t, raw: [], rotation: true })) : [];

// ---- groups of turns ----------------------------------------------------------------

// Turns on one axis close together: a double, a slice, or a single turn.
// Grouping only looks at cube-frame faces, so it doesn't depend on the hold.
function groupMoves(moves, from, to) {
  const groups = [];
  let cur = [];
  for (let i = from; i < to; i++) {
    const m = moves[i];
    const item = { index: i, face: m.face, amount: m.amount, t: m.t };
    const prev = cur[cur.length - 1];
    const joins =
      prev &&
      AXIS[prev.face] === AXIS[item.face] &&
      ((item.face === prev.face && item.t - prev.t <= DOUBLE_GAP_MS) ||
        (item.face !== prev.face && item.t - prev.t <= SLICE_GAP_MS));
    if (prev && !joins) {
      groups.push(describeGroup(cur));
      cur = [];
    }
    cur.push(item);
  }
  if (cur.length) groups.push(describeGroup(cur));
  return groups;
}

function describeGroup(items) {
  const faces = new Set(items.map((g) => g.face));
  let net = 0;
  for (const g of items) net += g.amount;
  return {
    items,
    // one face only, and it ends up turned
    single: faces.size === 1 && mod4(net) !== 0 ? { face: items[0].face, amount: mod4(net) } : null,
    // turned and turned back (a wobble)
    wobble: faces.size === 1 && mod4(net) === 0,
    t0: items[0].t,
    t1: items[items.length - 1].t,
  };
}

// The plain reading: face turns, doubles merged, quick opposite pairs as slices.
function emitPlain(items, centres, { wideLeft = false, extraRaw = [] } = {}) {
  const shown = items.map((g) => ({ ...g, dface: displayFaceOf(centres, g.face) }));
  const axis = AXIS[shown[0].dface];
  const pos = POSITIVE[axis];
  const negf = NEGATIVE[axis];
  let a = 0;
  let b = 0;
  for (const g of shown) {
    if (g.dface === pos) a += g.amount;
    else b += g.amount;
  }
  a = mod4(a);
  b = mod4(b);
  const last = shown[shown.length - 1];
  const raw = [...shown.map((g) => g.index), ...extraRaw].sort((x, y) => x - y);
  const one = (text) => [{ text, t: last.t, raw }];

  if (a === 0 && b === 0) {
    // Turned and turned back (e.g. a misfire): keep what actually happened.
    return {
      tokens: shown.map((g) => ({ text: formatToken(g.dface, g.amount), t: g.t, raw: [g.index] })),
      centres,
    };
  }
  // Roux after the first block: the left block is never turned, so a left-layer
  // turn is really r (R + M), which the cube reports as L plus moved centres.
  if (wideLeft && axis === "x" && a === 0 && b) {
    return { tokens: one(formatToken("r", b)), centres: rotateHold(centres, "x", b) };
  }
  if (a && b && mod4(a + b) === 0) {
    const sl = SLICE[axis];
    return { tokens: one(formatToken(sl.name, sl.sign * a)), centres: rotateHold(centres, sl.rot, -a) };
  }
  // Single face, or both faces turned the same way: list them in order.
  const firstFace = shown[0].dface;
  const order = firstFace === pos ? [[pos, a], [negf, b]] : [[negf, b], [pos, a]];
  const tokens = [];
  for (const [face, amt] of order) if (amt) tokens.push({ text: formatToken(face, amt), t: last.t, raw });
  return { tokens, centres };
}

// One face turned, read as a wide turn of the opposite side: the cube reports
// r as L, with the centres (and so the hold) turned along with R.
function emitWide(group, centres, phase) {
  const d = displayFaceOf(centres, group.single.face);
  const o = OPP[d];
  const k = group.single.amount;
  const axis = AXIS[o];
  const sign = POSITIVE[axis] === o ? 1 : -1;
  const last = group.items[group.items.length - 1];
  const text = formatToken(o.toLowerCase(), k);
  return {
    tokens: [{ text, t: last.t, raw: group.items.map((g) => g.index) }],
    centres: rotateHold(centres, axis, sign * k),
    cost: WIDE_COST[phase][o.toLowerCase()],
  };
}

// Readings that start at group gi: [{ next, tokens, centres, cost }].
function readingsAt(groups, gi, centres, step) {
  const g = groups[gi];
  const out = [];
  const plain = emitPlain(g.items, centres, { wideLeft: !!step.wideLeft });
  // Showing a wobble (U U') is honest but noisy: a reading that explains it
  // away (a loose slice) is preferred.
  const noise = step.flexible && g.wobble ? WOBBLE_COST : 0;
  out.push({ next: gi + 1, ...plain, cost: awkwardness(plain.tokens) + noise });
  if (!step.flexible || !g.single) return out;

  const phase = step.phase || "f2l";
  const wide = emitWide(g, centres, phase);
  out.push({ next: gi + 1, tokens: wide.tokens, centres: wide.centres, cost: wide.cost });

  // A slice that came in as two separate turns, maybe with wobbles between.
  for (let gj = gi + 1; gj < groups.length && gj <= gi + 3; gj++) {
    const h = groups[gj];
    if (h.t0 - g.t1 > LOOSE_SLICE_MS) break;
    if (h.wobble) continue;
    if (h.single && h.single.face === OPP[g.single.face] && mod4(g.single.amount + h.single.amount) === 0) {
      const wobbles = groups.slice(gi + 1, gj).flatMap((w) => w.items.map((x) => x.index));
      const r = emitPlain([...g.items, ...h.items], centres, { extraRaw: wobbles });
      out.push({ next: gj + 1, ...r, cost: awkwardness(r.tokens) + LOOSE_SLICE_COST[phase] });
    }
    break;
  }
  return out;
}

// ---- search ---------------------------------------------------------------------

const Y_OPTIONS = ["", "y", "y'", "y2"];
const ALL_ROTATIONS = ROT_ALGS;

/**
 * @param moves  [{ face, amount, t }] cube-frame turns
 * @param steps  [{ from, to, autoRotate?, wideLeft?, flexible?, phase?, anchor? }]
 *               ranges over `moves`.
 *   autoRotate  the step may start with a rotation (y; any rotation if flexible)
 *   flexible    turns may be read as wide turns / loose slices (CFOP)
 *   phase       "cross" | "f2l" | "ll": how likely those readings are
 *   anchor      cube-frame face that is on the bottom when the step ends
 *   The readings are chosen over the whole solve (cheapest total), not step by
 *   step, since every change of hold changes how all later moves read.
 * @param rotation  initial orientation, e.g. "z2"
 * @param opts.gyroHolds  per move: the hold the gyro measured before it (or null)
 * @returns {{ steps: Array<Array<{text,t,raw,rotation?}>>, alg: string, frame: Frame, cost: number }}
 */
export function buildDisplay(moves, steps, rotation = "", opts = {}) {
  const gyro = Array.isArray(opts.gyroHolds) ? opts.gyroHolds : null;
  const first = new Frame(rotation);
  let layer = new Map();
  layer.set(holdKey(first.centres), { cost: 0, perStep: [], centres: first.centres });

  const keep = (map, centres, node) => {
    const k = holdKey(centres);
    const prev = map.get(k);
    if (!prev || node.cost < prev.cost) map.set(k, node);
  };

  for (const step of steps) {
    const groups = groupMoves(moves, step.from, step.to);
    const t0 = groups.length ? groups[0].t0 : 0;
    const options = !step.autoRotate || !groups.length ? [""] : step.flexible ? ALL_ROTATIONS : Y_OPTIONS;

    // at[gi]: best readings of this step's first gi groups, by hold.
    const at = Array.from({ length: groups.length + 1 }, () => new Map());
    for (const node of layer.values()) {
      for (const rot of options) {
        const centres = turnHold(node.centres, rot);
        keep(at[0], centres, {
          cost: node.cost + rotationCost(rot),
          perStep: node.perStep,
          tokens: rotationTokens(rot, t0),
          centres,
        });
      }
    }

    for (let gi = 0; gi < groups.length; gi++) {
      const want = gyro ? gyro[groups[gi].items[0].index] : null;
      for (const node of at[gi].values()) {
        const starts = [node];
        // The gyro saw the cube turned: allow the rotation right here.
        if (want && holdKey(want) !== holdKey(node.centres)) {
          const alg = rotationBetween(node.centres, want);
          if (alg) {
            starts.push({
              ...node,
              cost: node.cost + GYRO_ROTATION_COST * alg.split(" ").length,
              tokens: [...node.tokens, ...rotationTokens(alg, groups[gi].t0)],
              centres: want,
            });
          }
        }
        for (const s of starts) {
          const miss = want && holdKey(want) !== holdKey(s.centres) ? GYRO_COST : 0;
          for (const r of readingsAt(groups, gi, s.centres, step)) {
            keep(at[r.next], r.centres, {
              cost: s.cost + r.cost + miss,
              perStep: s.perStep,
              tokens: [...s.tokens, ...r.tokens],
              centres: r.centres,
            });
          }
        }
      }
    }

    const next = new Map();
    for (const node of at[groups.length].values()) {
      const off = step.anchor && displayFaceOf(node.centres, step.anchor) !== "D" ? ANCHOR_COST : 0;
      keep(next, node.centres, {
        cost: node.cost + off,
        perStep: [...node.perStep, node.tokens],
        centres: node.centres,
      });
    }
    layer = next;
  }

  let best = null;
  for (const node of layer.values()) if (!best || node.cost < best.cost) best = node;
  const frame = new Frame("");
  frame.centres = best.centres;
  const perStep = best.perStep;
  const alg = [rotation, ...perStep.flat().map((x) => x.text)].filter(Boolean).join(" ");
  return { steps: perStep, alg, frame, cost: best.cost };
}

/** Where cube-frame face `face` is held after displaying `steps` from `rotation`. */
export function displayFaceAfter(moves, steps, rotation, face) {
  return buildDisplay(moves, steps, rotation).frame.displayFace(face);
}

/** Rotation alg for a hold (e.g. "x2 y"), "" for the standard one. */
export function rotationForHold(centres) {
  return ORIENTS.get(holdKey(centres))?.alg ?? "";
}

/**
 * Gyro holds per move, given the hold at the first move: the gyro's rotation
 * since then (see orientation.js gyroTrack) applied to that hold.
 */
export function gyroHolds(track, startCentres) {
  if (!track) return null;
  const startKey = holdKey(startCentres);
  // display position of each cube-frame face at the start
  const pos0 = {};
  for (let p = 0; p < 6; p++) pos0[startKey[p]] = "URFDLB"[p];
  return track.map((map) => {
    // face f now points where face map[f] pointed at the start
    const key = new Array(6);
    for (const f of "URFDLB") key["URFDLB".indexOf(pos0[map[f]])] = f;
    return holdForKey(key.join(""));
  });
}
