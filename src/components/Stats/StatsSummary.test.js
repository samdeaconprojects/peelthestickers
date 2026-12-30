// These tests check the colors, sizes and layout classes each group gets,
// which the role/text queries can't reach, so they read the DOM directly.
/* eslint-disable testing-library/no-node-access, testing-library/no-container */
import React from "react";
import { render, fireEvent } from "@testing-library/react";
import StatsSummary, { StatsSummaryCompare, StatsSummaryOverviewMini } from "./StatsSummary";

const makeSolves = (count, base) =>
  Array.from({ length: count }, (_, i) => ({
    time: base + ((i * 37) % 900),
    datetime: new Date(Date.UTC(2026, 10, 2, 0, i)).toISOString(),
    fullIndex: i,
    scramble: "R U",
    event: "333",
  }));

test("the solve range counts from the index offset", () => {
  const row = (props) =>
    render(<StatsSummary hideOverall summaryLayout="row" mode="session" viewMode="standard" {...props} />)
      .container;
  const el = row({ solves: makeSolves(100, 8000), solveIndexOffset: 400 });
  expect(el.querySelector(".ssViewMeta--range").textContent).toBe("401–500");

  const hidden = row({ solves: makeSolves(100, 8000), solveIndexOffset: null });
  expect(hidden.querySelector(".ssViewMeta--range")).toBeNull();
});

test("A and B share one summary row: A on top, B below, each in its color", () => {
  const onStatSelect = jest.fn();
  const onSideOpen = jest.fn();
  const { container } = render(
    <StatsSummaryCompare
      a={{ solves: makeSolves(100, 8000), solveIndexOffset: 400, scopeSolveTotal: 500, color: "#ff00ff" }}
      b={{ solves: makeSolves(40, 9000), solveIndexOffset: null, scopeSolveTotal: 1240, color: "#3366ff" }}
      onStatSelect={onStatSelect}
      onSideOpen={onSideOpen}
    />
  );

  // One header per column, sized for the larger group (A's 100 solves reach AO100).
  const headers = Array.from(container.querySelectorAll(".ssSharedMetricHeader")).map((el) => el.textContent);
  expect(headers).toEqual(["MO3", "AO5", "AO12", "AO25", "AO50", "AO100"]);

  const singleColumn = container.querySelector(".ssSharedMetricColumn--singleMetric");
  const singles = singleColumn.querySelectorAll(".ssCompareValueBlock:not(.ssCompareValueBlock--worst) .ssCompareValue");
  // Each group's worst sits under its own best: A best, A worst, B best, B worst.
  const stacked = Array.from(singleColumn.querySelectorAll(".ssCompareValueBlock")).map((el) =>
    el.classList.contains("ssCompareValueBlock--worst") ? "worst" : "best"
  );
  expect(stacked).toEqual(["best", "worst", "best", "worst"]);
  expect(Array.from(singles).map((el) => el.textContent)).toEqual(["8.00", "9.00"]);
  expect(singles[0].style.color).toBe("rgb(255, 0, 255)");
  expect(singles[1].style.color).toBe("rgb(51, 102, 255)");
  // B's single is slower, so it is the dimmed one.
  expect(singles[1].closest(".ssCompareValueBlock").classList.contains("is-behind")).toBe(true);
  expect(singles[0].closest(".ssCompareValueBlock").classList.contains("is-behind")).toBe(false);

  // Each side's lead shows its count, its scope total and (when known) its range.
  const leads = container.querySelectorAll(".ssCompareLeadSide");
  expect(leads[0].textContent).toContain("100 / 500");
  expect(leads[0].textContent).toContain("401-500");
  expect(leads[1].textContent).toContain("40 / 1,240");
  expect(leads[1].querySelector(".ssViewMeta--range")).toBeNull();

  // Mean, Med and the rest read label, A's value, then B's, side by side.
  const metaCells = Array.from(container.querySelector(".ssCompareMetaGrid").children).slice(0, 3);
  expect(metaCells[0].textContent).toBe("Mean");
  expect(metaCells[1].style.color).toBe("rgb(255, 0, 255)");
  expect(metaCells[2].style.color).toBe("rgb(51, 102, 255)");

  fireEvent.click(singles[1]);
  expect(onStatSelect).toHaveBeenCalledWith(
    expect.objectContaining({ source: "compare", metricKey: "single", value: 9000 })
  );
  fireEvent.click(leads[1]);
  expect(onSideOpen).toHaveBeenCalledWith("compare");
});

test("the solves label names the scope's whole count, only when the window is part of it", () => {
  const row = (total) =>
    render(
      <StatsSummary
        hideOverall
        summaryLayout="row"
        mode="session"
        viewMode="standard"
        solves={makeSolves(100, 8000)}
        scopeSolveTotal={total}
      />
    ).container;
  const part = row(58880);
  expect(part.querySelector(".ssViewCountValue").textContent).toBe("100");
  expect(part.querySelector(".ssViewCountLabel").textContent).toBe("of 58,880 solves");
  expect(row(100).querySelector(".ssViewCountLabel").textContent).toBe("solves");
});

test("a day-bucket range leaves out the stats buckets don't store instead of showing dashes", () => {
  const bucketSummary = {
    SolveCountTotal: 449,
    SolveCountIncluded: 436,
    MeanMs: 80380,
    SumFinalTimeMs: 35045680,
    BestSingleMs: 32490,
    WorstSingleMs: 351320,
    BestAo12Ms: 49430,
    WorstAo12Ms: 186010,
    BestAo25Ms: 52560,
  };
  const { container } = render(
    <StatsSummary
      hideOverall
      summaryLayout="row"
      mode="session"
      viewMode="standard"
      solves={[]}
      bucketSummary={bucketSummary}
      bucketItems={[{ BucketDay: "2026-11-26" }, { BucketDay: "2026-12-29" }]}
      onStatSelect={jest.fn()}
    />
  );
  const column = (name) =>
    Array.from(container.querySelectorAll(".ssSharedMetricColumn--ao")).find(
      (el) => el.querySelector(".ssSharedMetricHeader").textContent === name
    );
  const worst = (name) => column(name).querySelector(".ssTileMetricValueBlock--worst");
  expect(worst("AO12").textContent).toBe("3:06.01");
  expect(column("AO25").textContent).toContain("52.56");
  // Blank, but still there so the bests line up; and nothing to click.
  expect(worst("AO25").textContent).toBe("\u00a0");
  expect(worst("AO25").querySelector("button")).toBeNull();

  const labels = Array.from(container.querySelectorAll(".ssSharedMetaLabel")).map((el) => el.textContent);
  expect(labels).toEqual(["Mean", "SD", "+2 Count", "DNF Count", "Sum"]);
});

test("the overview strip leaves out averages longer than the scope", () => {
  const labels = (count) =>
    Array.from(
      render(<StatsSummaryOverviewMini overallStats={{ SolveCountTotal: count }} />).container.querySelectorAll(
        ".ssOverviewMiniLabel"
      )
    ).map((el) => el.textContent);
  expect(labels(449)).toEqual(["Overview", "Mean", "Single", "AO5", "AO12", "AO25", "AO50", "AO100"]);
  expect(labels(1000)).toContain("AO1000");
});
