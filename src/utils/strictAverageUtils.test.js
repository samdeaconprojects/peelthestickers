import {
  buildStrictWindowList,
  countStrictWindowsUnder,
  pickSubThresholds,
} from "./strictAverageUtils";

const s = (time, penalty) => ({ time, penalty });

describe("buildStrictWindowList", () => {
  it("chunks into non-overlapping ao5s with trims and an in-progress tail", () => {
    const solves = [
      s(10000), s(9000), s(11000), s(12000), s(8000), // ao5 = 10000
      s(9500), s(9500), s(9500), s(9500), s(20000, "DNF"), // ao5 = 9500
      s(7000), s(7000), // in progress
    ];
    const { windows, inProgress } = buildStrictWindowList(solves, 5, "ao");
    expect(windows.map((w) => w.startIndex)).toEqual([0, 5]);
    expect(windows[0].value).toBeCloseTo(10000);
    expect(windows[0].trimmedSide).toEqual({ 4: "low", 3: "high" });
    expect(windows[1].value).toBeCloseTo(9500);
    expect(inProgress.solves).toHaveLength(2);
    expect(inProgress.startIndex).toBe(10);
  });

  it("splits a 100-solve view into exactly 20 ao5s with nothing left over", () => {
    const solves = Array.from({ length: 100 }, (_, i) => s(9000 + i));
    const { windows, inProgress } = buildStrictWindowList(solves, 5, "ao");
    expect(windows).toHaveLength(20);
    expect(windows[0].startIndex).toBe(0);
    expect(inProgress).toBeNull();
  });

  it("marks two-DNF ao5s as DNF", () => {
    const solves = [s(1, "DNF"), s(1, "DNF"), s(9000), s(9000), s(9000)];
    const { windows } = buildStrictWindowList(solves, 5, "ao");
    expect(windows[0].isDnf).toBe(true);
    expect(countStrictWindowsUnder(windows, [99999])[0].count).toBe(0);
  });
});

describe("sub-X helpers", () => {
  it("counts windows under each threshold and picks a 1s ladder for 3x3 times", () => {
    const windows = [9400, 9900, 10100, 10800, 12500].map((value) => ({ value }));
    expect(countStrictWindowsUnder(windows, [10000, 11000])).toEqual([
      { threshold: 10000, count: 2 },
      { threshold: 11000, count: 4 },
    ]);
    expect(pickSubThresholds(windows)).toEqual([10000, 11000, 12000]);
  });
});
