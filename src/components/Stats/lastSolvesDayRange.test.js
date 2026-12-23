import { findLastSolvesStartDay } from "./lastSolvesDayRange";

const items = [
  { BucketDay: "2026-12-01", SolveCountTotal: 3000 },
  { BucketDay: "2026-12-23", SolveCountTotal: 1500 },
  { BucketDay: "2026-12-10", SolveCountTotal: 2000 },
];

test("counts back whole days from the newest until n solves are covered", () => {
  expect(findLastSolvesStartDay(items, 1500)).toBe("2026-12-23");
  expect(findLastSolvesStartDay(items, 1501)).toBe("2026-12-10");
  expect(findLastSolvesStartDay(items, 5000)).toBe("2026-12-01");
});

test("falls back to the first day when there are fewer solves than n", () => {
  expect(findLastSolvesStartDay(items, 50000)).toBe("2026-12-01");
  expect(findLastSolvesStartDay([], 5000)).toBe("");
});
