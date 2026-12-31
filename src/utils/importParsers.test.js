import { csTimerScrambleTypeInfo, detectTextFormat, eventFromScramble, normalizeDate } from "./importParsers";

test.each([
  ["333", "333", false],
  ["333oh", "333OH", false],
  ["r3ni", "MBLD", false],
  ["444wca", "444", false],
  ["mgmp", "MEGAMINX", false],
  ["skb", "SKEWB", false],
  ["ftoso", "FTO", false],
  ["pll", "333", true],
  ["zbll", "333", true],
  ["222eg1", "222", true],
  ["RrUu", "444", true],
  ["pyrl4e", "PYRAMINX", true],
  ["gearso", null, false],
  ["input", null, false],
])("csTimer scramble type %s", (type, event, practice) => {
  expect(csTimerScrambleTypeInfo(type)).toEqual({ event, practice });
});

test.each([
  ["R U2 F' R2 U F2 R' U2 F", "222"],
  ["L2 D2 L2 U' R2 U' B2 L2 D R2 U' F' L2 D L' U F R2 U2", "333"],
  [`${"R Uw2 F' ".repeat(14)}R U`, "444"],
  [`${"R Uw2 F' ".repeat(20)}`, "555"],
  [`${"R 3Uw2 F' Bw ".repeat(20)}`, "666"],
  [`${"R 3Uw2 F' Bw ".repeat(25)}`, "777"],
  ["(1,0) / (-3,3) / (2,-1)", "SQ1"],
  ["(1, 0)/ (3, 3)/", "SQ1"],
  ["R++ D-- R++ D-- U'", "MEGAMINX"],
  ["U R' L B' U' R L' U l r' b", "PYRAMINX"],
  ["U R' L B' U' R L' U", null],
  ["", null],
  ["warm up", null],
])("scramble %j is for %s", (scramble, event) => {
  expect(eventFromScramble(scramble)).toBe(event);
});

test.each([
  ["", "empty"],
  ["\uFEFF {}", "json"],
  ["[1]", "json"],
  ["No.;Time;Comment;Scramble;Date", "csv"],
  ["time,scramble", "csv"],
  ["9.31\tR U", "csv"],
  ['"12.34";"R U"', "csv"],
  ["DNF(9.31);R U", "csv"],
  ["9.31, 8.22, 7.10", "lines"],
  ["9.31 | R U", "lines"],
])("%j looks like %s", (text, format) => {
  expect(detectTextFormat(text)).toBe(format);
});

test("reads the dates csTimer and spreadsheets write", () => {
  expect(normalizeDate("2025-10-01 17:12:59")).toBe(new Date(2025, 9, 1, 17, 12, 59).getTime());
  expect(normalizeDate("N/A")).toBeNull();
  expect(normalizeDate(1500000000)).toBe(1500000000000);
  expect(normalizeDate("2026-01-02")).toBe(Date.UTC(2026, 0, 2, 12));
});
