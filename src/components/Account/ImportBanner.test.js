import { act, render, screen } from "@testing-library/react";
import ImportBanner from "./ImportBanner";
import { listImportJobs } from "../../services/importJobs";

jest.mock("../../services/importJobs", () => ({
  listImportJobs: jest.fn(),
  cancelImportJob: jest.fn(),
  isActiveImportJob: (job) => ["QUEUED", "RUNNING", "FINALIZING"].includes(job?.status),
}));

const job = (status, scannedSolves) => ({
  items: [{ jobID: "j1", mode: "background", status, scannedSolves, stagedSolves: 1000, processedSolves: scannedSolves, updatedAt: new Date().toISOString() }],
});
const pass = async (ms) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

test("keeps following an import when the server is briefly unreachable", async () => {
  jest.useFakeTimers();
  listImportJobs
    .mockResolvedValueOnce(job("RUNNING", 400))
    .mockRejectedValueOnce(new Error("502"))
    .mockRejectedValueOnce(new Error("502"))
    .mockResolvedValueOnce(job("COMPLETED", 1000));
  render(<ImportBanner userID="u1" isSignedIn />);
  await pass(0);
  expect(screen.getByRole("status")).toHaveTextContent("400 of 1,000");
  await pass(4000);
  await pass(15000);
  expect(screen.getByRole("status")).toHaveTextContent("400 of 1,000");
  await pass(15000);
  expect(screen.getByRole("status")).toHaveTextContent("Import finished: 1,000 solves added.");
  await pass(60000);
  expect(listImportJobs).toHaveBeenCalledTimes(4);
  jest.useRealTimers();
});
