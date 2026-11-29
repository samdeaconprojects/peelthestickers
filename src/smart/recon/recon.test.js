import {
  SOLVED,
  applyAlg,
  applyMove,
  centerOf,
  invertAlg,
  isSolved,
  rotationBringing,
  tokenizeAlg,
  stickerHome,
} from "./cube3";
import { PLL_ALGS, getPllTable, recognizePll } from "./lastLayer";
import { quatForFaceMap, mulQuat, normalizeQuat, gyroTrack } from "./orientation";
import { faceMapForRotation } from "./cube3";
import { analyzeSolve, reconstructionText } from "./analyze";

// Re-orient a physical state so every centre is on its own face (the cube frame
// a smart cube reports in).
function toCubeFrame(state) {
  const from = "URFDLB".split("").find((f) => centerOf(state, f) === "U");
  const fromF = "URFDLB".split("").find((f) => centerOf(state, f) === "F");
  const rot = rotationBringing(from, "U", fromF, "F");
  return rot ? applyAlg(state, rot) : state;
}

const FACE_TURNS = [];
for (const f of "URFDLB") for (const s of ["", "'", "2"]) FACE_TURNS.push(f + s);

// Simulate a smart cube: physical moves (any notation) -> reported quarter turns.
// Rotation that re-holds a physical state in the cube frame.
function holdOf(state) {
  const from = "URFDLB".split("").find((f) => centerOf(state, f) === "U");
  const fromF = "URFDLB".split("").find((f) => centerOf(state, f) === "F");
  return rotationBringing(from, "U", fromF, "F") || "";
}

// The core's orientation (cube frame -> world) while the solver holds `state`,
// with a hand's wobble and an arbitrary heading, like a real gyro.
function gyroReading(state, rnd, { noise, yaw }) {
  const map = faceMapForRotation(invertAlg(holdOf(state)));
  const tilt = normalizeQuat({ w: 1, x: rnd() * noise, y: rnd() * noise, z: rnd() * noise });
  const heading = { w: Math.cos(yaw / 2), x: 0, y: Math.sin(yaw / 2), z: 0 };
  return mulQuat(heading, mulQuat(tilt, quatForFaceMap(map)));
}

function simulate(physicalAlg, { gap = 300, sliceGap = 25, start = SOLVED, gyro = null } = {}) {
  let phys = start;
  const out = [];
  let t = 0;
  let seed = 3;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648 - 0.5;
  };
  for (const tok of tokenizeAlg(physicalAlg)) {
    const q = gyro ? gyroReading(phys, rnd, gyro) : undefined;
    const before = toCubeFrame(phys);
    phys = applyMove(phys, tok);
    const after = toCubeFrame(phys);
    if (before === after) continue; // rotation
    let found = null;
    for (const a of FACE_TURNS) {
      if (applyMove(before, a) === after) { found = [a]; break; }
    }
    if (!found) {
      outer: for (const a of FACE_TURNS) for (const b of FACE_TURNS) {
        if (a[0] === b[0]) continue;
        if (applyMove(applyMove(before, a), b) === after) { found = [a, b]; break outer; }
      }
    }
    if (!found) throw new Error(`cannot report ${tok}`);
    // Report as quarter turns.
    const quarters = [];
    for (const f of found) {
      if (f.endsWith("2")) quarters.push(f[0], f[0]);
      else quarters.push(f);
    }
    // interleave opposite faces of a slice like real hardware does
    if (found.length === 2) {
      const qa = found[0].endsWith("2") ? [found[0][0], found[0][0]] : [found[0]];
      const qb = found[1].endsWith("2") ? [found[1][0], found[1][0]] : [found[1]];
      quarters.length = 0;
      for (let i = 0; i < Math.max(qa.length, qb.length); i++) {
        if (qa[i]) quarters.push(qa[i]);
        if (qb[i]) quarters.push(qb[i]);
      }
    }
    t += gap;
    quarters.forEach((mv, i) => out.push(q ? { move: mv, t: t + i * sliceGap, q } : { move: mv, t: t + i * sliceGap }));
    t += (quarters.length - 1) * sliceGap;
  }
  const t0 = out[0]?.t || 0;
  return out.map((m) => ({ ...m, t: m.t - t0 }));
}

describe("last layer tables", () => {
  test("every PLL alg is a valid, distinct PLL", () => {
    for (const [name, alg] of Object.entries(PLL_ALGS)) {
      const s = applyAlg(SOLVED, alg);
      // ends solved up to a U turn and a rotation
      const ok = ["", "U", "U2", "U'"].some((u) => isSolved(applyAlg(applyAlg(SOLVED, invertAlg(alg)), alg + " " + u)));
      expect([name, ok]).toEqual([name, true]);
      const inv = toCubeFrame(applyAlg(SOLVED, invertAlg(alg)));
      // Every sticker below the top row of the side faces (and all of D) is home.
      const misplaced = [];
      for (let i = 9; i < 54; i++) {
        const row = Math.floor((i % 9) / 3);
        const isTopRow = row === 0 && !(i >= 27 && i < 36);
        if (!isTopRow && !stickerHome(inv, i)) misplaced.push(i);
      }
      expect([name, misplaced]).toEqual([name, []]);
      for (let i = 0; i < 9; i++) expect([name, stickerHome(inv, i)]).toEqual([name, true]);
      void s;
    }
    expect(getPllTable().size).toBe(21);
  });

  test("every reachable PLL state is recognised", () => {
    const names = Object.keys(PLL_ALGS);
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let trial = 0; trial < 150; trial++) {
      let s = SOLVED;
      for (let k = 0; k < 4; k++) {
        s = applyAlg(s, ["", "U", "U2", "U'"][rnd(4)]);
        s = toCubeFrame(applyAlg(s, invertAlg(PLL_ALGS[names[rnd(names.length)]])));
      }
      expect(recognizePll(s)).not.toBeNull();
    }
  });

});

describe("analyzeSolve", () => {
  const cfopSolution = [
    ["cross", "D2 F' R B' L2 D'"],
    ["pair1", "U R U' R'"],
    ["pair2", "U' L' U L"],
    ["pair3", "U2 R' U R"],
    ["pair4", "L U' L'"],
    ["oll", "R U R' U R U2 R'"],
    ["pll", "R U R' U' R' F R2 U' R' U' R U R' F' U"],
  ];

  test("CFOP steps, cases and timings", () => {
    const solution = cfopSolution.map((x) => x[1]).join(" ");
    const scramble = invertAlg(solution);
    const moves = simulate(solution);
    const a = analyzeSolve({ startState: applyAlg(SOLVED, scramble), moves });
    expect(a.method).toBe("CFOP");
    expect(a.solved).toBe(true);
    expect(a.bottom).toBe("D");
    expect(a.rotation).toBe("");
    expect(a.steps.map((s) => s.key)).toEqual(cfopSolution.map((x) => x[0]));
    a.steps.forEach((s, i) => {
      expect(s.tokens.map((x) => x.text).join(" ")).toBe(cfopSolution[i][1]);
    });
    expect(a.steps.find((s) => s.key === "oll").caseName).toBe("OLL 27 · Sune");
    expect(a.steps.find((s) => s.key === "pll").caseName).toBe("T perm");
    // recognition = gap before the step's first move
    expect(a.steps[1].recognitionMs).toBe(300);
    expect(a.totalMs).toBe(moves[moves.length - 1].t);
    expect(reconstructionText(a)).toContain("// OLL (OLL 27 · Sune)");
  });

  test("CFOP with the cross on top gets a z2 and relabelled moves", () => {
    const solution = "z2 " + cfopSolution.map((x) => x[1]).join(" ");
    // Scrambled white-top; the solver turns it over (z2) and solves.
    const movesOnly = cfopSolution.map((x) => x[1]).join(" ");
    const start = applyAlg(SOLVED, `z2 ${invertAlg(movesOnly)} z2`);
    const moves = simulate(solution, { start });
    const a = analyzeSolve({ startState: start, moves });
    expect(a.bottom).toBe("U");
    expect(a.bottomColour).toBe("white");
    expect(a.rotation).toBe("z2");
    expect(a.steps.map((s) => s.key)).toEqual(cfopSolution.map((x) => x[0]));
    expect(a.displayAlg).toBe(solution);
  });

  test("Roux with r and M moves reads like the solver wrote it", () => {
    const steps = [
      ["fb", "D' F2 L' B U2 L F'"],
      ["sb", "r' U' R U2 r U r' U' R' U R"],
      ["cmll", "U R U R' U R U2 R'"],
      ["lse", "M' U M U2 M' U' M2 U2"],
    ];
    const solution = steps.map((x) => x[1]).join(" ");
    const phys = applyAlg(SOLVED, invertAlg(solution));
    const moves = simulate(solution, { start: phys });
    const a = analyzeSolve({ startState: toCubeFrame(phys), moves });
    expect(a.method).toBe("Roux");
    expect(a.steps.map((s) => s.key)).toEqual(steps.map((x) => x[0]));
    a.steps.forEach((s, i) => expect(s.tokens.map((x) => x.text).join(" ")).toBe(steps[i][1]));
  });

  test("Roux with M slices", () => {
    const steps = [
      ["fb", "D' F2 L' B U2 L F'"],
      ["sb", "R' U M' U' R U R'"],
      ["cmll", "U R U R' U R U2 R'"],
      ["lse", "M' U M U2 M' U' M2 U2"],
    ];
    const solution = steps.map((x) => x[1]).join(" ");
    const phys = applyAlg(SOLVED, invertAlg(solution));
    const moves = simulate(solution, { start: phys });
    const start = toCubeFrame(phys);
    const a = analyzeSolve({ startState: start, moves });
    expect(a.method).toBe("Roux");
    expect(a.steps.map((s) => s.key)).toEqual(steps.map((x) => x[0]));
    expect(a.displayAlg).toBe(solution);
    expect(isSolved(applyAlg(start, a.displayAlg))).toBe(true);
  });

  test("a Roux solve tagged CFOP is shown as Roux and flagged; force keeps the tag", () => {
    const steps = ["D' F2 L' B U2 L F'", "R' U M' U' R U R'", "U R U R' U R U2 R'", "M' U M U2 M' U' M2 U2"];
    const solution = steps.join(" ");
    const phys = applyAlg(SOLVED, invertAlg(solution));
    const moves = simulate(solution, { start: phys });
    const start = toCubeFrame(phys);
    const a = analyzeSolve({ startState: start, moves, method: "CFOP" });
    expect(a.method).toBe("Roux");
    expect(a.detectedMethod).toBe("Roux");
    expect(a.taggedMethod).toBe("CFOP");
    expect(a.methodMismatch).toBe(true);
    const forced = analyzeSolve({ startState: start, moves, method: "CFOP", force: true });
    expect(forced.method).toBe("CFOP");
    expect(forced.methodMismatch).toBe(false);
    expect(analyzeSolve({ startState: start, moves, method: "Roux" }).methodMismatch).toBe(false);
  });

  test("a CFOP solve tagged CFOP or untagged is not flagged", () => {
    const solution = cfopSolution.map((x) => x[1]).join(" ");
    const moves = simulate(solution);
    const start = applyAlg(SOLVED, invertAlg(solution));
    expect(analyzeSolve({ startState: start, moves, method: "CFOP" }).methodMismatch).toBe(false);
    const untagged = analyzeSolve({ startState: start, moves });
    expect(untagged.methodMismatch).toBe(false);
    expect(untagged.detectedMethod).toBe("CFOP");
    const taggedRoux = analyzeSolve({ startState: start, moves, method: "Roux" });
    expect(taggedRoux.method).toBe("CFOP");
    expect(taggedRoux.methodMismatch).toBe(true);
  });

  test("pairs done after a y rotation read as R-moves", () => {
    const solution = [
      "D2 F' R B' L2 D'",
      "y U R U' R'",
      "y' U' L' U L",
      "R U R' U R U2 R'",
      "R U R' U' R' F R2 U' R' U' R U R' F' U",
    ];
    // Smart cubes can't see the rotations: simulate, then analyse.
    const all = solution.join(" ");
    const movesOnly = invertAlg(invertAlg(all));
    let state = SOLVED;
    // physical start: undo the whole thing (rotations included) and re-hold
    state = toCubeFrame(applyAlg(SOLVED, invertAlg(movesOnly)));
    const moves = simulate(all, { start: state });
    const a = analyzeSolve({ startState: state, moves });
    expect(a.method).toBe("CFOP");
    const f2l = a.steps.filter((s) => s.group === "f2l");
    expect(f2l[0].tokens.map((x) => x.text).join(" ")).toBe("y U R U' R'");
    expect(f2l[0].stm).toBe(4);
    expect(isSolved(applyAlg(state, a.displayAlg))).toBe(true);
    // the second pair needs a rotation too; either hand is fine, B-turns are not
    expect(f2l[1].tokens.some((x) => x.text[0] === "B")).toBe(false);
    expect(f2l[1].stm).toBe(4);
  });

  // A real solve: an M' in the OLL came in as L, a wobble, and a late R'.
  // Missing that slice used to leave the hold off by an x for the rest of the
  // solve, so the PLL read as F and D turns.
  const ollSliceSolve = [
    ["cross", "D B' L' R' D"],
    ["pair1", "y' U2 R' U R L' U L"],
    ["pair2", "U2 F' U F"],
    ["pair3", "y2 U2 F' U2 F U' R U R'"],
    ["pair4", "L' U L U' F U F'"],
    ["oll", "y M' U M U2 M' U M"],
    ["pll", "U' R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R U2"],
  ];
  const textOf = (s) => s.tokens.map((x) => x.text).join(" ");

  test("a slice reported loosely (with a wobble between) keeps the hold", () => {
    const all = ollSliceSolve.map((x) => x[1]).join(" ");
    const phys = applyAlg(SOLVED, invertAlg(all));
    const start = toCubeFrame(phys);
    const moves = simulate(all, { start: phys });
    const n = simulate(ollSliceSolve.slice(0, 5).map((x) => x[1]).join(" ") + " y", { start: phys }).length;
    // first half of the M' at n, second half 300ms late, a U U' wobble between
    const wobble = "UD".includes(moves[n].move[0]) ? "F" : "U";
    const loose = [
      ...moves.slice(0, n + 1),
      { move: wobble, t: moves[n].t + 90 },
      { move: `${wobble}'`, t: moves[n].t + 150 },
      ...moves.slice(n + 1).map((m) => ({ ...m, t: m.t + 300 })),
    ];
    for (const ms of [moves, loose]) {
      const a = analyzeSolve({ startState: start, moves: ms });
      expect(a.method).toBe("CFOP");
      const oll = a.steps.find((s) => s.key === "oll");
      const pll = a.steps.find((s) => s.key === "pll");
      expect(textOf(oll)).toBe("y M' U M U2 M' U M");
      expect(oll.caseName).toMatch(/^OLL 28/);
      expect(textOf(pll)).toBe(ollSliceSolve[6][1]);
      expect(pll.caseName).toBe("F perm");
      expect(isSolved(applyAlg(applyAlg(start, a.rotation), a.steps.flatMap((s) => s.tokens.map((x) => x.text))))).toBe(true);
    }
  });

  test("OLLs with r read as r, F2L inserts with L stay L", () => {
    const solution = [
      "D2 F' R B' L2 D'",
      "U L U' L'",
      "R U R' U R U2 R'",
      "r U R' U' r' F R F'",
      "R U R' U' R' F R2 U' R' U' R U R' F' U",
    ];
    const all = solution.join(" ");
    const phys = applyAlg(SOLVED, invertAlg(all));
    const a = analyzeSolve({ startState: toCubeFrame(phys), moves: simulate(all, { start: phys }) });
    const all2 = a.steps.map(textOf).join(" ");
    expect(all2).toContain("U L U' L'");
    expect(all2).toContain("r U R' U' r' F R F'");
    expect(all2).toContain("R U R' U' R' F R2 U' R' U' R U R' F' U");
  });

  test("with a gyro, rotations the cube can't report are shown", () => {
    const steps = [
      "x2 y D B' L' R' D",
      "y' U2 R' U R L' U L",
      "U2 R' U R",
      "y2 U2 F' U2 F U' R U R'",
      "L' U L U' F U F'",
      "y r U R' U' r' F R F'",
      "x R' U R' D2 R U' R' D2 R2 x' U",
    ];
    const all = steps.join(" ");
    const phys = applyAlg(SOLVED, invertAlg(all));
    const start = toCubeFrame(phys);
    const moves = simulate(all, { start: phys, gyro: { noise: 0.4, yaw: 0.7 } });
    const a = analyzeSolve({ startState: start, moves });
    expect(a.gyro).toBe(true);
    // everything after the inspection rotation reads exactly as it was done
    const shown = a.steps.flatMap((s) => s.tokens.map((x) => x.text)).join(" ");
    expect(shown).toBe(steps.join(" ").replace(/^x2 y /, ""));
    expect(a.steps.find((s) => s.key === "pll").caseName).toBe("Aa perm");
    expect(isSolved(applyAlg(start, a.displayAlg))).toBe(true);

    // The same solve without the gyro still reads validly and keeps the LL on U.
    const blind = analyzeSolve({ startState: start, moves: moves.map(({ q, ...m }) => m) });
    expect(blind.gyro).toBe(false);
    expect(isSolved(applyAlg(start, blind.displayAlg))).toBe(true);
    expect(textOf(blind.steps.find((s) => s.key === "oll"))).toBe("y r U R' U' r' F R F'");
  });

  test("a gyro that stopped reporting is ignored", () => {
    const moves = [{ move: "R", t: 0, q: [1, 0, 0, 0] }, { move: "U", t: 100, q: [1, 0, 0, 0] }];
    expect(gyroTrack(moves)).toBeNull();
    expect(gyroTrack([{ move: "R", t: 0 }, { move: "U", t: 100 }])).toBeNull();
  });

  test("double turns merge only when quick", () => {
    const start = applyAlg(SOLVED, "R2 U");
    const quick = analyzeSolve({ startState: start, moves: [{ move: "U'", t: 0 }, { move: "R", t: 400 }, { move: "R", t: 480 }] });
    expect(quick.steps.flatMap((x) => x.tokens).length).toBe(2);
    const slow = analyzeSolve({ startState: start, moves: [{ move: "U'", t: 0 }, { move: "R", t: 400 }, { move: "R", t: 1400 }] });
    expect(slow.steps.flatMap((x) => x.tokens).length).toBe(3);
  });

  test("unsolved / unrecognised solves still produce a move list", () => {
    const a = analyzeSolve({ startState: applyAlg(SOLVED, "R U F"), moves: [{ move: "F'", t: 0 }] });
    expect(a.solved).toBe(false);
    expect(a.steps.flatMap((x) => x.tokens)).toHaveLength(1);
  });
});

describe("solve records", () => {
  const { fitMoveTimes, buildSmartRecord, readSmartRecord } = require("./solveRecord");
  test("cube clock beats jittery host arrival times", () => {
    const samples = [0, 100, 250, 400].map((c, i) => ({ cubeTs: 5000 + c, hostTs: 90000 + c + [0, 40, -10, 30][i] }));
    expect(fitMoveTimes(samples)).toEqual([0, 100, 250, 400]);
    expect(fitMoveTimes([{ hostTs: 10 }, { hostTs: 60 }])).toEqual([0, 50]);
  });
  test("round trip and v1 fallback", () => {
    const rec = buildSmartRecord({ provider: "gan", reason: "solved", startState: applyAlg(SOLVED, "R'"), moves: [{ move: "R", cubeTs: 1, hostTs: 2 }] });
    const back = readSmartRecord(rec);
    expect(back.moves).toEqual([{ move: "R", t: 0 }]);
    expect(back.startSource).toBe("recorded");
    const v1 = readSmartRecord({ Reason: "solved", Moves: [{ move: "U", hostTs: 0, facelets: null }, { move: "R", hostTs: 300 }] });
    expect(isSolved(applyAlg(v1.startState, "U R"))).toBe(true);
    expect(v1.moves[1].t).toBe(300);
  });
  test("gyro orientation is stored per move in the cube frame and read back", () => {
    // provider frame: +X red, +Y blue, +Z white; a quarter turn about white = y
    const s2 = Math.SQRT1_2;
    const rec = buildSmartRecord({
      provider: "gan",
      reason: "solved",
      startState: applyAlg(SOLVED, "U' R'"),
      moves: [
        { move: "R", cubeTs: 1, hostTs: 2, q: { x: 0, y: 0, z: 0, w: 1 } },
        { move: "U", cubeTs: 100, hostTs: 102, q: { x: 0, y: 0, z: s2, w: s2 } },
      ],
    });
    expect(rec.Orient).toEqual([[1000, 0, 0, 0], [707, 0, 707, 0]]);
    const back = readSmartRecord(rec);
    expect(back.moves[1].q).toEqual([0.707, 0, 0.707, 0]);
    // mostly missing: not stored
    const none = buildSmartRecord({ provider: "gan", reason: "solved", startState: SOLVED, moves: [{ move: "R", hostTs: 0 }, { move: "R'", hostTs: 9 }] });
    expect(none.Orient).toBeUndefined();
  });
});
