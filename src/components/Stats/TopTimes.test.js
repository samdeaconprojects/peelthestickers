import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TopTimes from "./TopTimes";
import { getTimeCutoffs, getTopResults } from "../../services/getTopResults";

jest.mock("../../services/getTopResults", () => ({ getTopResults: jest.fn(), getTimeCutoffs: jest.fn() }));

const ao5 = {
  ms: 9000,
  startSolveSK: "s0",
  endAt: "2026-04-04T10:00:00Z",
  solves: [8000, 9000, 9010, 8990, null].map((ms, i) => ({ sk: `s${i}`, ms, penalty: ms == null ? "DNF" : "" })),
};

beforeEach(() => {
  window.localStorage.clear();
  getTimeCutoffs.mockReset();
  getTopResults.mockReset();
  getTopResults.mockImplementation(async (_, { kind }) =>
    kind === "ao5" ? [ao5] : [{ ms: 8480, startSolveSK: "a", endAt: "2026-04-04T10:00:00Z" }]
  );
});

test("ranks the session it is given and opens singles, averages and their solves", async () => {
  const onOpenResult = jest.fn(async () => true);
  const props = { userID: "u1", event: "333", sessionID: "main", profileColor: "#2EC4B6", onOpenResult };
  const { rerender } = render(<TopTimes {...props} />);

  const single = await screen.findByText("8.48");
  expect(getTopResults).toHaveBeenLastCalledWith("u1", expect.objectContaining({ event: "333", sessionID: "main", kind: "single" }));
  fireEvent.click(single);
  await waitFor(() => expect(onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ startSolveSK: "a", rank: 1 })));

  fireEvent.click(screen.getByText("Ao5"));
  const dnf = await screen.findByText("DNF");
  expect(dnf.className).toContain("dashed-border-max");
  expect(screen.getByText("8.00").className).toContain("dashed-border-min");

  fireEvent.click(dnf);
  await waitFor(() =>
    expect(onOpenResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ startSolveSK: "s4", kind: expect.objectContaining({ size: 1 }) })
    )
  );
  await waitFor(() => expect(dnf.getAttribute("aria-busy")).toBe("false"));
  fireEvent.click(screen.getByTitle("Open this Ao5"));
  await waitFor(() =>
    expect(onOpenResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ startSolveSK: "s0", kind: expect.objectContaining({ size: 5 }) })
    )
  );

  rerender(<TopTimes {...props} sessionID="" />);
  expect(screen.getByText("Ranking your times…")).toBeTruthy();
  await screen.findByText("DNF");
});

test("sorts by date keeping each time's place, and colors against all solves on request", async () => {
  getTopResults.mockResolvedValue([
    { ms: 5000, startSolveSK: "a", endAt: "2026-02-01T10:00:00Z" },
    { ms: 5500, startSolveSK: "b", endAt: "2026-03-01T10:00:00Z" },
    { ms: 6000, startSolveSK: "c", endAt: "2026-01-01T10:00:00Z" },
  ]);
  getTimeCutoffs.mockResolvedValue([5500, 7000, 8000, 9000]);
  const onOpenResult = jest.fn(async () => true);
  const props = { userID: "u1", event: "333", sessionID: "main", onOpenResult };
  const { container, unmount } = render(<TopTimes {...props} />);
  const shown = () => [...container.querySelectorAll(".TimeItem")].map((el) => el.textContent);

  await screen.findByText("5.00");
  expect(shown()).toEqual(["5.00", "5.50", "6.00"]);
  expect(screen.getByText("6.00").className).toContain("slowest");
  expect(getTimeCutoffs).not.toHaveBeenCalled();

  fireEvent.click(screen.getByText("Newest"));
  expect(shown()).toEqual(["5.50", "5.00", "6.00"]);
  fireEvent.click(screen.getByText("5.50"));
  await waitFor(() => expect(onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ startSolveSK: "b", rank: 2 })));
  fireEvent.click(screen.getByText("Oldest"));
  expect(shown()).toEqual(["6.00", "5.00", "5.50"]);

  fireEvent.click(screen.getByText("All solves"));
  await waitFor(() => expect(screen.getByText("6.00").className).toContain("faster"));
  expect(screen.getByText("5.50").className).toContain("fastest");

  unmount();
  render(<TopTimes {...props} />);
  await screen.findByText("5.00");
  expect(screen.getByText("Oldest").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("All solves").getAttribute("aria-pressed")).toBe("true");
});
