import {
  getMegaminxFaces,
  parseMegaminxMove,
  solvedMegaminxFaces,
  MEGAMINX_FACE_NAMES,
} from "./megaminxFaces";

const SOLVED = solvedMegaminxFaces();

function invert(alg) {
  const flip = { "++": "--", "--": "++", "'": "", "": "'" };
  return alg
    .trim()
    .split(/\s+/)
    .reverse()
    .map((m) => {
      const [, face, mod = ""] = /^([RDU])(\+\+|--|')?$/.exec(m);
      return face + flip[mod];
    })
    .join(" ");
}

describe("megaminxFaces", () => {
  test("parses WCA megaminx notation", () => {
    expect(parseMegaminxMove("R++")).toEqual({ face: "R", plus: true });
    expect(parseMegaminxMove("D--")).toEqual({ face: "D", plus: false });
    expect(parseMegaminxMove("U'")).toEqual({ face: "U", prime: true });
    expect(parseMegaminxMove("U")).toEqual({ face: "U", prime: false });
    expect(parseMegaminxMove("R")).toBeNull();
    expect(parseMegaminxMove("U++")).toBeNull();
  });

  test.each(["R++", "R--", "D++", "D--", "U", "U'"])("%s has order 5", (m) => {
    expect(getMegaminxFaces(Array(5).fill(m).join(" "))).toEqual(SOLVED);
    expect(getMegaminxFaces(m)).not.toEqual(SOLVED);
  });

  test("a move followed by its inverse is solved", () => {
    expect(getMegaminxFaces("R++ R--")).toEqual(SOLVED);
    expect(getMegaminxFaces("D-- D++")).toEqual(SOLVED);
    expect(getMegaminxFaces("U U'")).toEqual(SOLVED);
  });

  test("a scramble followed by its inverse is solved", () => {
    const scramble = `R-- D-- R-- D++ R-- D++ R-- D-- R-- D++ U
      R-- D++ R++ D-- R++ D++ R++ D++ R++ D-- U'
      R-- D-- R++ D-- R-- D-- R-- D-- R++ D++ U`;
    const faces = getMegaminxFaces(scramble);
    expect(faces).not.toEqual(SOLVED);
    expect(getMegaminxFaces(`${scramble} ${invert(scramble)}`)).toEqual(SOLVED);
  });

  test("every move keeps 11 stickers of each colour", () => {
    const faces = getMegaminxFaces("R++ D-- U R-- D++ U' R++ D++ U");
    const counts = {};
    faces.flat().forEach((c) => (counts[c] = (counts[c] || 0) + 1));
    MEGAMINX_FACE_NAMES.forEach((c) => expect(counts[c]).toBe(11));
  });

  test("turn directions match WCA notation", () => {
    // U clockwise: R's top stickers come to F
    expect(getMegaminxFaces("U")[1][1]).toBe("red");
    // R++: F's stickers go up to U
    expect(getMegaminxFaces("R++")[0][0]).not.toBe("white");
    // D++ turns like D clockwise from below: F's lower stickers go to R
    expect(getMegaminxFaces("D++")[2][0]).not.toBe("red");
  });
});
