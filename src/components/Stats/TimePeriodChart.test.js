import { buildSolvePace } from "./TimePeriodChart";

const at = (iso) => ({ datetime: iso, time: 10000 });

describe("buildSolvePace", () => {
  it("counts solves per hour only across active stretches and finds the busiest clock hour", () => {
    const solves = [];
    // 31 solves one minute apart (30 intervals in 30 min) -> 60/hr while solving.
    for (let i = 0; i <= 30; i += 1) {
      solves.push(at(new Date(2026, 11, 17, 20, i).toISOString()));
    }
    // A long break, then 3 more a minute apart; the 2-hour gap is not solving time.
    for (let i = 0; i < 3; i += 1) {
      solves.push(at(new Date(2026, 11, 17, 23, i).toISOString()));
    }
    const pace = buildSolvePace(solves);
    expect(pace.perHour).toBeCloseTo(60);
    expect(pace.activeHours).toBeCloseTo(32 / 60);
    expect(pace.busiestHourCount).toBe(31);
    expect(pace.busiestHourStart.getHours()).toBe(20);
  });

  it("has no pace with too few timed gaps", () => {
    expect(buildSolvePace([at("2026-12-17T20:00:00Z")]).perHour).toBeNull();
  });
});
