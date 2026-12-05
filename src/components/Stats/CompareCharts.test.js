// These tests check the colors, sizes and layout classes each group gets,
// which the role/text queries can't reach, so they read the DOM directly.
/* eslint-disable testing-library/no-node-access, testing-library/no-container */
import React from "react";
import { render } from "@testing-library/react";
import BarChart from "./BarChart";
import PercentBarBuilder from "./PercentBarBuilder";

// The charts size themselves from a ResizeObserver; jsdom has none and lays
// nothing out, so give every element a fixed size and report it at once.
let originalWidth;
let originalHeight;
beforeAll(() => {
  originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 300 });
  global.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      this.callback([]);
    }
    disconnect() {}
  };
});
afterAll(() => {
  if (originalWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalWidth);
  if (originalHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalHeight);
  delete global.ResizeObserver;
});

const solvesAt = (times) => times.map((time, i) => ({ time, datetime: `2026-11-0${(i % 9) + 1}T00:00:00Z` }));
const speedPalette = { mode: "gradient", primary: "#00ff00", stops: ["#00ff00", "#ffff00", "#ff0000"] };
const legendItems = [
  { id: "primary", shortLabel: "A", label: "A · Moyu V10", fullLabel: "3x3 · Main · Moyu V10", color: "#ff00ff" },
  { id: "compare", shortLabel: "B", label: "B · Gan 17", fullLabel: "3x3 · Main · Gan 17", color: "#3366ff" },
];
const comparison = (solves) => [{ id: "compare", label: "B · Gan 17", solves, style: speedPalette }];

test("side-by-side bars use each group's color, not the speed palette", () => {
  const { container } = render(
    <BarChart
      solves={solvesAt([7200, 8100, 8400, 9900])}
      comparisonSeries={comparison(solvesAt([7600, 8300, 10200]))}
      seriesStyle={speedPalette}
      legendItems={legendItems}
    />
  );

  const fills = Array.from(container.querySelectorAll("rect"))
    .map((rect) => rect.getAttribute("fill"))
    .filter((fill) => fill && fill !== "none" && !fill.startsWith("rgba"));
  expect(fills.length).toBeGreaterThan(0);
  expect(new Set(fills)).toEqual(new Set(["#ff00ff", "#3366ff"]));

  const legend = Array.from(container.querySelectorAll(".lineChartLegendItem"));
  expect(legend.map((el) => el.textContent)).toEqual(["A · Moyu V10", "B · Gan 17"]);
  expect(legend[1].getAttribute("title")).toBe("3x3 · Main · Gan 17");
  // Plain names in each group's color: no pill, no dot.
  expect(container.querySelectorAll(".lineChartLegendSwatch")).toHaveLength(0);
  expect(legend.map((el) => el.querySelector(".lineChartLegendLabel").style.color)).toEqual([
    "rgb(255, 0, 255)",
    "rgb(51, 102, 255)",
  ]);
});

test("the percent bars are named A and B in their group colors", () => {
  const { container } = render(
    <PercentBarBuilder
      solves={solvesAt([7200, 8100, 12000])}
      comparisonSeries={comparison(solvesAt([7600, 11300]))}
      seriesStyle={speedPalette}
      legendItems={legendItems}
      onSliceClick={() => {}}
    />
  );

  const names = Array.from(container.querySelectorAll("[title]")).filter((el) =>
    ["A", "B"].includes(el.textContent)
  );
  expect(names.map((el) => el.textContent)).toEqual(["A", "B"]);
  expect(names[0].style.color).toBe("rgb(255, 0, 255)");
  expect(names[1].style.color).toBe("rgb(51, 102, 255)");
  // One line each, so a long name can't shrink one bar next to the other.
  expect(names.every((el) => el.style.whiteSpace === "nowrap")).toBe(true);
  expect(names[1].getAttribute("title")).toBe("3x3 · Main · Gan 17");

  const percents = Array.from(container.querySelectorAll("span")).filter((el) => /%$/.test(el.textContent));
  expect(percents.map((el) => [el.textContent, el.style.color])).toEqual([
    ["33.3%", "rgb(255, 0, 255)"],
    ["50.0%", "rgb(51, 102, 255)"],
  ]);
});
