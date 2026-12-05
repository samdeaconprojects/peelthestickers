// These tests check the colors, sizes and layout classes each group gets,
// which the role/text queries can't reach, so they read the DOM directly.
/* eslint-disable testing-library/no-node-access, testing-library/no-container */
import React from "react";
import { render } from "@testing-library/react";
import TagBreakdownPie, { mergeCompareBuckets, buildBucketData } from "./TagBreakdownPie";

jest.mock("../../contexts/SettingsContext", () => ({
  useSettings: () => ({ settings: { tagBreakdownShowAllLabels: true }, updateSettings: () => {} }),
}));

let minute = 0;
const solve = (time, CubeModel) => ({
  time,
  scramble: "R U",
  event: "333",
  datetime: new Date(Date.UTC(2026, 0, 1, 0, (minute += 1))).toISOString(),
  tags: { CubeModel },
});
const solvesA = [solve(8000, "Moyu V10"), solve(10000, "Moyu V10"), solve(7000, "Aolong")];
const solvesB = [solve(9500, "Moyu V10"), solve(6500, "Aolong"), solve(9000, "Tornado")];

test("merged buckets keep each group's numbers and mark the faster average", () => {
  const merged = mergeCompareBuckets(
    buildBucketData(solvesA, "CubeModel"),
    buildBucketData(solvesB, "CubeModel")
  );
  const byKey = Object.fromEntries(merged.map((bucket) => [bucket.key, bucket]));
  expect(byKey["Moyu V10"].value).toBe(3);
  expect(byKey["Moyu V10"].a.averageMs).toBe(9000);
  expect(byKey["Moyu V10"].b.averageMs).toBe(9500);
  expect(byKey["Moyu V10"].winner).toBe("a");
  expect(byKey.Aolong.winner).toBe("b");
  expect(byKey.Tornado.a).toBeNull();
  expect(byKey.Tornado.winner).toBeNull();
});

test("a solve in both groups is listed once in the merged slice", () => {
  const shared = solvesA[0];
  const merged = mergeCompareBuckets(
    buildBucketData(solvesA, "CubeModel"),
    buildBucketData([shared], "CubeModel")
  );
  expect(merged.find((bucket) => bucket.key === "Moyu V10").solves).toHaveLength(2);
});

test("two-group pie labels show A and B, coloring only the winner", () => {
  render(
    <TagBreakdownPie
      compareMode
      solves={solvesA}
      compareSolves={solvesB}
      compareColors={{ a: "#ffcc00", b: "#00cc66" }}
      compareLabels={{ a: "Main", b: "OH" }}
    />
  );

  const labels = Array.from(document.querySelectorAll(".pieChartCallout")).map((node) => ({
    name: node.querySelector(".pieChartCalloutPrimary").textContent,
    runs: Array.from(node.querySelectorAll(".pieChartCalloutSecondary tspan")).map((t) => [
      t.textContent,
      t.style.fill,
    ]),
  }));
  const moyu = labels.find((label) => label.name === "Moyu V10");
  expect(moyu.runs.map(([text]) => text).join("")).toBe("A 9.00 · B 9.50 · 3 solves");
  expect(moyu.runs[0][1]).toBe("#ffcc00");
  expect(moyu.runs[2][1]).not.toBe("#00cc66");

  const aolong = labels.find((label) => label.name === "Aolong");
  expect(aolong.runs[2][1]).toBe("#00cc66");
  expect(aolong.runs[0][1]).not.toBe("#ffcc00");

  // Focus card lists both groups by name.
  expect(document.querySelectorAll(".tagBreakdownCompareSide")).toHaveLength(2);
  expect(document.body.textContent).toContain("A · Main");
  expect(document.body.textContent).toContain("B · OH");
});
