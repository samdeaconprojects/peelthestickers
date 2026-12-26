import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TopResultsModal from "./TopResultsModal";
import { getTopResults } from "../../services/getTopResults";

jest.mock("../../services/getTopResults", () => ({ getTopResults: jest.fn() }));

const props = {
  isOpen: true,
  onClose: () => {},
  userID: "u1",
  events: [{ value: "333", label: "3x3" }, { value: "444", label: "4x4" }],
  initialEvent: "333",
  sessionsList: [
    { Event: "333", SessionID: "slow", SessionName: "Slow" },
    { Event: "333", SessionID: "main", SessionName: "Main" },
    { Event: "444", SessionID: "comp", SessionName: "Comp" },
  ],
  onOpenResult: async () => true,
};

beforeEach(() => getTopResults.mockResolvedValue([{ ms: 8480, startSolveSK: "a" }]));

test("opens on the Main session, or every session when an event has no Main", async () => {
  render(<TopResultsModal {...props} />);
  await screen.findByText("8.48");
  expect(getTopResults).toHaveBeenCalledTimes(1);
  expect(getTopResults).toHaveBeenLastCalledWith("u1", expect.objectContaining({ event: "333", sessionID: "main" }));
  expect(screen.getByLabelText("Session").value).toBe("main");

  fireEvent.change(screen.getByLabelText("Event"), { target: { value: "444" } });
  await waitFor(() =>
    expect(getTopResults).toHaveBeenLastCalledWith("u1", expect.objectContaining({ event: "444", sessionID: "" }))
  );
  await screen.findByText("8.48");
});
