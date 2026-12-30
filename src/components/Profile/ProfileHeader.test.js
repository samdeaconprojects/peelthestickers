import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProfileHeader from "./ProfileHeader";

jest.mock("../PuzzleSVGs/PuzzleSVG", () => () => null);
jest.mock("./FollowListPanel", () => () => null);
jest.mock("../Groups/ProfileGroups", () => ({
  __esModule: true,
  default: () => null,
  useProfileGroups: () => ({ status: "ready", clubs: [{}, {}] }),
}));

const HOUR = 3600000;
const tiles = (sessionStats) => {
  const { container } = render(
    <MemoryRouter>
      <ProfileHeader isOwn user={{ UserID: "sam", WCAID: "2013DEAC01" }} sessionStats={sessionStats} />
    </MemoryRouter>
  );
  return Array.from(container.querySelectorAll(".widget"), (w) => w.textContent);
};

test("six tiles, with most solves and most time sharing one", () => {
  const all = tiles({ 333: { main: { SolveCountTotal: 56111, SumFinalTimeMs: 145 * HOUR } } });
  expect(all).toHaveLength(6);
  expect(all[0]).toBe("Total Solves56,111");
  expect(all[3]).toBe("Most · 3x356,111solves · 145h 0m");
  expect(all[4]).toBe("Groups2");
});

test("names both events when they differ, solves first", () => {
  const all = tiles({
    333: { main: { SolveCountTotal: 100, SumFinalTimeMs: HOUR } },
    777: { main: { SolveCountTotal: 50, SumFinalTimeMs: 3 * HOUR } },
  });
  expect(all[3]).toBe("Most · 3x3 / 7x7100solves · 3h 0m");
});

test("no solves yet", () => {
  expect(tiles({ 222: { main: { SolveCountTotal: 0 } } })[3]).toBe("Most—");
  expect(screen.getByText("2013DEAC01")).toBeTruthy();
});
