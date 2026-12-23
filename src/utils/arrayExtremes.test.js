import { maxOf, minOf } from "./arrayExtremes";

test("matches Math.min/max and takes arrays too long to spread", () => {
  expect([minOf([3, -1, 2]), maxOf([3, -1, 2])]).toEqual([-1, 3]);
  expect([minOf([]), maxOf([])]).toEqual([Infinity, -Infinity]);
  const long = Array.from({ length: 1000000 }, (_, i) => i);
  expect([minOf(long), maxOf(long)]).toEqual([0, 999999]);
});
