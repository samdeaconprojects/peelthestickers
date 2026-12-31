import { runImport } from "./runImport";
import { cancelImportJob, createImportJob, queueImportJob, stageImportChunk } from "./importJobs";
import { createSession } from "./createSession";

jest.mock("./importJobs");
jest.mock("./createSession");

const readerFor = (destinations, chunks) => ({
  prepare: jest.fn(async () => ({
    total: chunks.reduce((n, c) => n + c.count, 0),
    repeats: 0,
    groups: destinations.map((destination) => ({ event: "333", destination, count: 1 })),
    chunks,
  })),
  chunk: jest.fn(async (index, sessionIDs) => ({ count: chunks[index].count, body: { data: `${index}:${sessionIDs}`, gzip: false } })),
});
const sessionsList = [{ Event: "333", SessionID: "s1", SessionName: "Slow" }, { Event: "222", SessionID: "s2", SessionName: "Fast" }];
const run = (reader, more) => runImport({ userID: "u", reader, plan: {}, format: "cstimer", sessionsList, ...more });

beforeEach(() => {
  jest.resetAllMocks();
  createImportJob.mockResolvedValue({ job: { jobID: "j" } });
  cancelImportJob.mockResolvedValue({});
  jest.spyOn(Date, "now").mockReturnValue(77);
});
afterEach(() => jest.restoreAllMocks());

test("reuses sessions by ID or name and creates the missing ones", async () => {
  const reader = readerFor(
    [{ sessionID: "main" }, { name: "slow" }, { name: "Fast" }, { sessionID: "old", name: "Old", opts: { a: 1 } }],
    [{ group: 0, count: 2 }, { group: 1, count: 3 }]
  );
  const progress = [];
  await run(reader, { onProgress: (p) => progress.push(p.uploaded) });
  expect(createSession.mock.calls).toEqual([
    ["u", "333", "import_fast_772", "Fast"],
    ["u", "333", "old", "Old", { a: 1 }],
  ]);
  expect(stageImportChunk.mock.calls.map((c) => c[2].data).sort()).toEqual([
    "0:main,s1,import_fast_772,old",
    "1:main,s1,import_fast_772,old",
  ]);
  expect(queueImportJob).toHaveBeenCalledWith("u", "j", 2);
  expect(progress).toEqual([0, 2, 5]);
});

test("an import over the allowance creates nothing", async () => {
  createImportJob.mockRejectedValue(new Error("over the limit"));
  await expect(run(readerFor([{ name: "New" }], [{ group: 0, count: 1 }]))).rejects.toThrow("over the limit");
  expect(createSession).not.toHaveBeenCalled();
  expect(stageImportChunk).not.toHaveBeenCalled();
});

test("a chunk the server refuses stops the import and clears what was uploaded", async () => {
  stageImportChunk.mockRejectedValue(Object.assign(new Error("too large"), { status: 413 }));
  await expect(run(readerFor([{ sessionID: "main" }], [{ group: 0, count: 1 }]))).rejects.toThrow(/0 of 1 solves: too large.*safe to try again/);
  expect(cancelImportJob).toHaveBeenCalledWith("u", "j");
  expect(queueImportJob).not.toHaveBeenCalled();
});
