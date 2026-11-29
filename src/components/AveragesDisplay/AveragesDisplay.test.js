import React from "react";
import { render, screen } from "@testing-library/react";
import AveragesDisplay from "./AveragesDisplay";

jest.mock("../../contexts/SettingsContext", () => ({
  useSettings: () => ({
    settings: { showStrictAverages: false, homeAveragesOrder: "single-first" },
  }),
}));

const solves = (times) => times.map((ms) => ({ time: ms, penalty: "" }));

function bestCell(key) {
  return document.querySelector(`.cell.best.avg-col--${key}`);
}

describe("AveragesDisplay best row", () => {
  it("falls back to the loaded solves when the stored best is null, not 0.00", () => {
    // 5 solves: ao5 = mean of the middle three = 3000.
    render(
      <AveragesDisplay
        currentSolves={solves([1000, 2000, 3000, 4000, 5000])}
        overallSessionStats={{ BestAo5Ms: null, BestAo25Ms: null }}
        setSelectedAverageSolves={() => {}}
      />
    );
    expect(bestCell("ao5").textContent).toBe("3.00");
    expect(bestCell("ao25").textContent).toBe("N/A");
    expect(screen.queryByText("0.00")).toBeNull();
  });

  it("uses the stored best when there is one", () => {
    render(
      <AveragesDisplay
        currentSolves={solves([1000, 2000, 3000, 4000, 5000])}
        overallSessionStats={{ BestAo5Ms: 2500 }}
        setSelectedAverageSolves={() => {}}
      />
    );
    expect(bestCell("ao5").textContent).toBe("2.50");
  });
});
