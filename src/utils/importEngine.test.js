import { TextDecoder, TextEncoder } from "util";
import { chunkRanges, createImportEngine } from "./importEngine";

// Browsers have it; jsdom doesn't.
global.TextDecoder = TextDecoder;

const csTimer = (sessions, sessionData) =>
  JSON.stringify({
    ...sessions,
    ...(sessionData ? { properties: { sessionData: JSON.stringify(sessionData) } } : {}),
  });

const row = (ms, date, flag = 0, scramble = "R U", comment = "") => [[flag, ms], scramble, comment, date];

// A file that hands out `size` bytes at a time whatever slice is asked for.
const fileOf = (text) => {
  const bytes = new TextEncoder().encode(text);
  return {
    size: bytes.length,
    slice: (from, to) => ({ arrayBuffer: async () => bytes.slice(from, to).buffer }),
  };
};

const read = async (source, choices = {}, tags = {}) => {
  const engine = createImportEngine();
  const info = await engine.load(typeof source === "string" ? { text: source } : source);
  const plan = await engine.prepare({
    choices: Object.fromEntries(
      info.sources.map((s) => [s.key, { event: s.event || "333", destination: s.key, ...choices[s.key] }])
    ),
    tags,
  });
  const solves = plan.chunks.flatMap((_, i) => engine.chunkSolves(i, plan.groups.map((g) => g.destination)));
  return { info, plan, solves, engine };
};

describe("csTimer's full export", () => {
  test("reads penalties, excluding the penalty from the time", async () => {
    const { solves } = await read(
      csTimer({ session1: [row(9000, 1500000000), row(9001, 1500000001, 2000), row(9002, 1500000002, -1)] })
    );
    expect(solves.map((s) => [s.time, s.originalTime, s.penalty])).toEqual([
      [9000, 9000, null],
      [9001, 9001, "+2"],
      [9002, 9002, "DNF"],
    ]);
  });

  test("uses the total time of multi-phase solves", async () => {
    const { solves } = await read(csTimer({ session1: [[[0, 9000, 3000, 1000], "R", "", 1500000000]] }));
    expect(solves[0].time).toBe(9000);
  });

  test("ignores the smart cube data csTimer adds to a solve", async () => {
    const { solves } = await read(
      csTimer({ session1: [[[0, 9000], "R", "", 1500000000, ["R'@0 U@120 ]}\\\"[", "333"]], row(8000, 1500000100)] })
    );
    expect(solves.map((s) => s.time)).toEqual([9000, 8000]);
  });

  test("reads sessions stored as JSON strings, skipping one that isn't JSON", async () => {
    const { solves } = await read(csTimer({ session1: JSON.stringify([row(1000, 1500000000)]), session2: "not json" }));
    expect(solves.map((s) => s.time)).toEqual([1000]);
  });

  test("lists sessions in csTimer's order, with their puzzles, names and dates", async () => {
    const { info } = await read(
      csTimer(
        {
          session1: [row(1000, 1500000000)],
          session2: [row(1000, 1500000001), row(1000, 1500000900)],
          session3: [row(1000, 1500000002)],
          session4: [],
          session5: [row(1000, 1500000003)],
        },
        {
          1: { name: 1, opt: {}, rank: 4 },
          2: { name: "One handed", opt: { scrType: "333oh" }, rank: 1 },
          3: { name: "PLL", opt: { scrType: "pll" }, rank: 2 },
          5: { name: "mystery", opt: { scrType: "gearso" }, rank: 3 },
        }
      )
    );
    expect(info.format).toBe("cstimer");
    expect(info.total).toBe(5);
    expect(info.sources.map((s) => [s.key, s.name, s.event, s.practice, s.count])).toEqual([
      ["session2", "One handed", "333OH", false, 2],
      ["session3", "PLL", "333", true, 1],
      ["session5", "mystery", null, false, 1],
      ["session1", "Session 1", "333", false, 1],
    ]);
    expect(info.sources[0]).toMatchObject({ first: 1500000001000, last: 1500000900000 });
  });

  test("goes by the scrambles when the session doesn't say its puzzle", async () => {
    const clock = "UR3+ DR2- DL1+ UL5- U4+ R6+ D3- L2+ ALL1+ y2 U2- R4+ D1+ L3- ALL5+";
    const { info } = await read(csTimer({ session1: [row(1000, 1500000000, 0, clock)] }));
    expect(info.sources[0]).toMatchObject({ event: null, guessedEvent: "CLOCK" });
  });

  test("dates undated solves just before the session's oldest dated one, in file order", async () => {
    const { solves } = await read(
      csTimer({ session1: [[[0, 1000], "A", ""], [[0, 1001], "B", "", 0], row(2000, 1500000000)] })
    );
    expect(solves.map((s) => [s.time, s.datetime])).toEqual([
      [1000, new Date(1500000000000 - 2000).toISOString()],
      [1001, new Date(1500000000000 - 1000).toISOString()],
      [2000, new Date(1500000000000).toISOString()],
    ]);
  });

  test("dates a session with no dates at all from 2000, the same way every time", async () => {
    // The server replaces anything earlier than 2000 with the time of the import.
    const text = csTimer({ session1: [[[0, 1000], "A", ""], [[0, 1001], "B", ""]] });
    const first = await read(text);
    const again = await read(text);
    expect(first.solves.map((s) => s.datetime)).toEqual(["2000-01-01T00:00:00.000Z", "2000-01-01T00:00:01.000Z"]);
    expect(again.solves).toEqual(first.solves);
  });
});

describe("csTimer's one-session exports", () => {
  const csv = [
    "No.;Time;Comment;Scramble;Date;P.1;P.2",
    "1;12.15;;L2 D2 F2 U' R2 U B2 L D2 R F2 U2 R' D B L;2025-10-01 17:12:59;5.00;7.15",
    '2;11.31+;"a;b ""c""";R U R\' U\';2025-10-01 17:13:44;11.31;',
    "3;DNF(1:02.03);;R U;N/A;62.03;",
  ].join("\r\n");

  test("reads the CSV", async () => {
    const { info, solves } = await read(csv);
    expect(info.format).toBe("cstimer-csv");
    expect(info.sources[0]).toMatchObject({ event: null, count: 3, undated: 1 });
    expect(solves.map((s) => [s.time, s.penalty, s.note])).toEqual([
      [62030, "DNF", ""],
      [12150, null, ""],
      [9310, "+2", 'a;b "c"'],
    ]);
    expect(solves[1].datetime).toBe(new Date(2025, 9, 1, 17, 12, 59).toISOString());
  });

  test("reads the session text, with or without scrambles and dates", async () => {
    const header = "Generated by csTimer on 2025-10-01 (solving from 2025-10-01 17:12:59 to 2025-10-01 17:20:00)\nsolves/total: 2/3\n\nsingle\n    best: 9.31\n    worst: 12.15\n\nTime List:\n";
    const { info, solves } = await read(
      `${header}1. (12.15[pop])   R U R' U'   @2025-10-01 17:12:59 \n2. 11.31+=5.00+6.31   F2 D   @2025-10-01 17:13:44 \n3. (DNF(10.04))   R2`
    );
    expect(info.format).toBe("cstimer-text");
    expect(solves.map((s) => [s.time, s.penalty, s.scramble, s.note])).toEqual([
      [10040, "DNF", "R2", ""],
      [12150, null, "R U R' U'", "pop"],
      [9310, "+2", "F2 D", ""],
    ]);

    const bare = await read(`${header}(12.15), 9.31, 11.31+, DNF`);
    expect(bare.solves.map((s) => [s.time, s.penalty])).toEqual([[12150, null], [9310, null], [9310, "+2"], [0, "DNF"]]);
  });

  test("keeps a megaminx scramble that runs over several lines", async () => {
    const { solves } = await read("1. 62.10   R++ D-- R-- D++ U\nR-- D++ R++ D-- U'   @2025-10-01 17:12:59 \n2. 60.00   R++ D-- U");
    expect(solves).toHaveLength(2);
    expect(solves.find((s) => s.time === 62100).scramble).toBe("R++ D-- R-- D++ U\nR-- D++ R++ D-- U'");
  });
});

describe("other formats", () => {
  test("splits a spreadsheet by its puzzle column", async () => {
    const { info } = await read("time,scramble,event,date\n9.31,R U,3x3,2026-01-01T12:00:00Z\n3.10,R U,2x2,2026-01-01T12:00:00Z\n8.80,R U,333,2026-01-02");
    expect(info.format).toBe("csv");
    expect(info.sources.map((s) => [s.event, s.count])).toEqual([["333", 2], ["222", 1]]);
  });

  test("reads JSON lists in seconds or milliseconds", async () => {
    expect((await read('[{"time":9310},{"time":8000}]')).solves.map((s) => s.time)).toEqual([9310, 8000]);
    expect((await read('{"solves":[{"time":9.31},{"time":8}]}')).solves.map((s) => s.time)).toEqual([9310, 8000]);
  });

  test("keeps a PTS export's sessions, whichever order its fields come in", async () => {
    const solve = (time, more = {}) => ({ rawTimeMs: time, datetime: "2026-01-01T12:00:00Z", scramble: `${time}`, ...more });
    const { info, solves } = await read(
      JSON.stringify({
        format: "pts-export",
        data: {
          sessions: [
            { session: { Event: "333", SessionID: "oh", SessionName: "Practice" }, solves: [solve(1000, { tags: { Method: "Roux" } })] },
            { solves: [solve(2000)], session: { Event: "RELAY_X", SessionID: "r1", SessionName: "Relays", SessionType: "RELAY", RelayLegs: ["222"] } },
          ],
        },
      })
    );
    expect(info.format).toBe("pts-export");
    expect(info.sources).toMatchObject([
      { event: "333", sessionID: "oh", name: "Practice", count: 1 },
      { event: "RELAY_X", sessionID: "r1", opts: { sessionType: "RELAY", relayLegs: ["222"] }, count: 1 },
    ]);
    expect(solves[0].tags).toEqual({ SolveSource: "Import", Method: "Roux" });
  });

  test("dates typed times now, a millisecond apart, and keeps repeats", async () => {
    const before = Date.now();
    const { solves } = await read("9.31\n9.31\n9.31 | R U | nice | one");
    const stamps = solves.map((s) => Date.parse(s.datetime));
    expect(stamps[0]).toBeGreaterThanOrEqual(before);
    expect([stamps[1] - stamps[0], stamps[2] - stamps[1]]).toEqual([1, 1]);
    expect(solves[2]).toMatchObject({ scramble: "R U", note: "nice | one" });
  });

  test.each([
    ["", "Paste something first."],
    ["hello\nthere", "No solves found"],
    ['{"a":1}', "No solves found in this JSON"],
    ['{"session1":[]}', "This export has no solves"],
    ['{"session1":[[[0,1000],"R","",1500000000],', "ends partway through"],
    ['{"session1":[[[0,1000],"R","",],', "isn't valid JSON"],
  ])("explains what's wrong with %j", async (text, message) => {
    await expect(createImportEngine().load({ text })).rejects.toThrow(message);
  });
});

describe("reading a file in pieces", () => {
  const texts = {
    json: `\uFEFF${csTimer(
      { session1: [row(1000, 1500000000, 0, 'R "\\', "héllo ☃ 🧊 ]}"), row(1001, 1500000001)], session2: JSON.stringify([row(5, 1500000002)]) },
      { 1: { name: 'a "b" \\ ]' } }
    )}`,
    csv: 'time;scramble;comment;date\r\n9.31;"R;\n""U""";"é";2026-01-01T12:00:00Z\r\n"8.00";x "y" z;;2026-01-02T12:00:00Z',
    lines: "1. 9.31   R U   @2026-01-01 12:00:00 \r\n2. 8.00   F2   @2026-01-02 12:00:00",
  };

  test.each(Object.keys(texts))("%s comes out the same wherever it is cut", async (kind) => {
    const bytes = new TextEncoder().encode(texts[kind]);
    const whole = await read(texts[kind]);
    expect(whole.solves.length).toBeGreaterThan(1);
    for (let cut = 1; cut < bytes.length; cut += 1) {
      // Two reads whose first slice ends at `cut`, mid-character and mid-escape included.
      const parts = [bytes.slice(0, cut), bytes.slice(cut)];
      const file = { size: 8 * 1024 * 1024, slice: () => ({ arrayBuffer: async () => parts.shift().buffer }) };
      const pieces = await read({ file });
      expect(pieces.solves).toEqual(whole.solves);
    }
  });

  test("reports progress", async () => {
    const seen = [];
    await createImportEngine().load({ file: fileOf("9.31\n8.00") }, (p) => seen.push(p));
    expect(seen).toEqual([{ done: 9, total: 9, solves: expect.any(Number) }]);
  });
});

describe("prepare", () => {
  const two = csTimer(
    { session1: [row(1000, 1500000000), row(1000, 1500000050)], session2: [row(2000, 1500000000, 0, "U")] },
    { 1: { name: "A" }, 2: { name: "B", opt: { scrType: "222so" } } }
  );

  test("sorts by date and drops exact repeats, even across sessions", async () => {
    const { plan, solves } = await read(
      csTimer({ session1: [row(2000, 1500000002), row(1000, 1500000001)], session2: [row(1000, 1500000001)] })
    );
    expect(plan.repeats).toBe(1);
    expect(solves.map((s) => s.time)).toEqual([1000, 2000]);
  });

  test("gives solves in the same second distinct stamps", async () => {
    const { solves } = await read(csTimer({ session1: [row(1000, 1500000000), row(1001, 1500000000), row(1002, 1500000000)] }));
    expect(new Set(solves.map((s) => s.datetime)).size).toBe(3);
  });

  test("a solve's stamp doesn't depend on which other sessions are imported, so re-imports match", async () => {
    const together = await read(two);
    const alone = await read(two, { session1: { skip: true } });
    expect(alone.solves).toHaveLength(1);
    expect(together.solves).toContainEqual(alone.solves[0]);
  });

  test("groups by puzzle and destination", async () => {
    const main = { sessionID: "main" };
    const apart = await read(two, { session1: { destination: main }, session2: { destination: main } });
    expect(apart.plan.groups).toEqual([
      { event: "333", destination: main, count: 2 },
      { event: "222", destination: main, count: 1 },
    ]);
    const merged = await read(two, { session1: { destination: main }, session2: { destination: main, event: "333" } });
    expect(merged.plan.groups).toEqual([{ event: "333", destination: main, count: 3 }]);
  });

  test("tags every solve, with a session's own tags over the shared ones", async () => {
    const { solves } = await read(two, { session2: { tags: { CubeModel: "GAN 251", Method: " " } } }, { Method: "Roux", CubeModel: "GAN 12" });
    expect(solves.find((s) => s.event === "222").tags).toEqual({ SolveSource: "Import", Method: "Roux", CubeModel: "GAN 251" });
    expect(solves.find((s) => s.event === "333").tags).toEqual({ SolveSource: "Import", Method: "Roux", CubeModel: "GAN 12" });
  });

  test("refuses an import with nothing in it or no puzzle", async () => {
    const engine = createImportEngine();
    await engine.load({ text: "9.31" });
    await expect(engine.prepare({ choices: { all: { skip: true, event: "333" } } })).rejects.toThrow("nothing to import");
    await expect(engine.prepare({})).rejects.toThrow("Pick a puzzle");
  });

  test("handles 200,000 out-of-order solves quickly and keeps every one", async () => {
    const rows = Array.from({ length: 200000 }, (_, i) => row(i, 1400000000 + ((i * 7919) % 200000)));
    const text = csTimer({ session1: rows });
    const startedAt = Date.now();
    const engine = createImportEngine();
    await engine.load({ text });
    const plan = await engine.prepare({ choices: { session1: { event: "333" } } });
    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(plan.total).toBe(200000);
    expect(plan.chunks).toHaveLength(134);
    const first = engine.chunkSolves(0, ["main"]);
    const last = engine.chunkSolves(133, ["main"]);
    expect(first[0].datetime < last[0].datetime).toBe(true);
  });
});

describe("chunkRanges", () => {
  test("caps chunks by count and covers every solve in order", () => {
    expect(chunkRanges(3501, () => 3)).toEqual([[0, 1500], [1500, 3000], [3000, 3501]]);
    expect(chunkRanges(0, () => 3)).toEqual([]);
  });

  test("makes chunks smaller when notes are long, and still sends one solve over the cap", () => {
    for (const [from, to] of chunkRanges(1500, () => 20000)) expect((to - from) * 20300).toBeLessThanOrEqual(6000000);
    expect(chunkRanges(2, () => 7000000)).toEqual([[0, 1], [1, 2]]);
  });
});
