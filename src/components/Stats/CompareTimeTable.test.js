// These tests check the colors, sizes and layout classes each group gets,
// which the role/text queries can't reach, so they read the DOM directly.
/* eslint-disable testing-library/no-node-access, testing-library/no-container */
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import CompareTimeTable from "./CompareTimeTable";

const day = (n) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const solvesA = [8000, 9000, 7000].map((time, i) => ({ time, datetime: day(i), scramble: "R U" }));
const solvesB = [8500, 8000, 7000, 9100].map((time, i) => ({ time, datetime: day(i), scramble: "F D" }));

const styleA = { primary: "#ffcc00" };
const styleB = { primary: "#00cc66" };

function winners() {
  return Array.from(document.querySelectorAll(".compare-cell .compare-time.is-winner")).map((el) =>
    el.textContent
  );
}

test("pairs A over B and borders only the faster time of each pair", () => {
  render(<CompareTimeTable solvesA={solvesA} solvesB={solvesB} styleA={styleA} styleB={styleB} />);

  const cells = document.querySelectorAll(".compare-cell");
  // Newest first, newest paired with newest: B's oldest solve has no A partner.
  expect(cells).toHaveLength(4);
  const firstCell = Array.from(cells[0].querySelectorAll(".compare-time")).map((el) => el.textContent);
  expect(firstCell).toEqual(["7.00", "9.10"]);
  const lastCell = Array.from(cells[3].querySelectorAll(".compare-time")).map((el) => el.textContent);
  expect(lastCell).toEqual(["—", "8.50"]);

  // 7.00 vs 9.10 -> A; 9.00 vs 7.00 -> B; 8.00 vs 8.00 -> tie (both). Lone B solve has no winner.
  expect(winners()).toEqual(["7.00", "7.00", "8.00", "8.00"]);
  const aWinner = Array.from(document.querySelectorAll(".compare-time.is-winner")).find(
    (el) => el.textContent === "7.00"
  );
  expect(aWinner.style.borderColor).toBe("#ffcc00");
});

test("table mode stacks A and B per line and colors the winner", () => {
  const onSolveOpen = jest.fn();
  render(
    <CompareTimeTable
      solvesA={solvesA}
      solvesB={solvesB.slice(0, 3)}
      styleA={styleA}
      styleB={styleB}
      onSolveOpen={onSolveOpen}
    />
  );
  fireEvent.click(screen.getByText("Table"));

  const lines = document.querySelectorAll(".compare-line");
  expect(lines).toHaveLength(3);
  const times = Array.from(lines[0].querySelectorAll(".compare-line-times .compare-time"));
  expect(times.map((el) => el.textContent)).toEqual(["7.00", "7.00"]);
  // A tie colors both.
  expect(times.every((el) => el.classList.contains("is-winner"))).toBe(true);

  fireEvent.click(times[1]);
  expect(onSolveOpen).toHaveBeenCalledWith(solvesB[2]);
});
