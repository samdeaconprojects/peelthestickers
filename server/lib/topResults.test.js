// Run with: npm test  (from server/)
const test = require("node:test");
const assert = require("node:assert");

const { computeWindowAverageMs, computeWindowMeanMs } = require("./ptsCore");
const {
  TOP_RESULT_KINDS,
  toSlimSolve,
  rollingWindowValues,
  rankTopResults,
  computeTimeCutoffs,
  createTopResultsCache,
} = require("./topResults");

function makeSolves(n, seed = 7) {
  let x = seed;
  const rand = () => (x = (x * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, (_, i) => {
    const raw = 8000 + Math.floor(rand() * 400) * 10;
    const roll = rand();
    const Penalty = roll < 0.04 ? "DNF" : roll < 0.1 ? "+2" : null;
    return {
      SK: `SOLVE#${String(i).padStart(6, "0")}#x`,
      CreatedAt: String(i).padStart(6, "0"),
      SessionID: "main",
      RawTimeMs: raw,
      Penalty,
    };
  });
}

test("rolling values match the stats rules at every window and size", () => {
  const items = makeSolves(1300);
  const slim = items.map(toSlimSolve);
  for (const config of Object.values(TOP_RESULT_KINDS)) {
    const values = rollingWindowValues(slim, config);
    assert.strictEqual(values.length, items.length - config.size + 1);
    values.forEach((value, i) => {
      const slice = items.slice(i, i + config.size);
      const expected = config.kind === "ao" ? computeWindowAverageMs(slice) : computeWindowMeanMs(slice);
      if (Number.isFinite(expected)) assert.strictEqual(value, expected, `${config.key} @${i}`);
      else assert.ok(Number.isNaN(value), `${config.key} @${i} should be DNF`);
    });
  }
});

test("separate averages share no solves and start from the same best", () => {
  const slim = makeSolves(400).map(toSlimSolve);
  const { separate, rolling } = rankTopResults(slim, TOP_RESULT_KINDS.ao5, 20);
  assert.strictEqual(separate.length, 20);
  assert.strictEqual(separate[0].startSolveSK, rolling[0].startSolveSK);
  const starts = separate.map((e) => Number(e.startAt)).sort((a, b) => a - b);
  for (let i = 1; i < starts.length; i += 1) assert.ok(starts[i] - starts[i - 1] >= 5);
  for (let i = 1; i < separate.length; i += 1) assert.ok(separate[i].ms >= separate[i - 1].ms);
});

test("singles skip DNFs and count +2s", () => {
  const slim = [
    { SK: "a", RawTimeMs: 5000, Penalty: "DNF" },
    { SK: "b", RawTimeMs: 6000, Penalty: "+2" },
    { SK: "c", RawTimeMs: 7000 },
  ].map(toSlimSolve);
  const { separate } = rankTopResults(slim, TOP_RESULT_KINDS.single);
  assert.deepStrictEqual(separate.map((e) => [e.startSolveSK, e.ms]), [["c", 7000], ["b", 8000]]);
});

test("too few solves, or only DNFs, rank nothing", () => {
  const slim = makeSolves(4).map(toSlimSolve);
  assert.deepStrictEqual(rankTopResults(slim, TOP_RESULT_KINDS.ao5), { separate: [], rolling: [] });
  const dnfs = Array.from({ length: 6 }, () => toSlimSolve({ SK: "x", RawTimeMs: 1, Penalty: "DNF" }));
  assert.deepStrictEqual(rankTopResults(dnfs, TOP_RESULT_KINDS.ao5).rolling, []);
});

test("cache only answers for the version it was built at", () => {
  const cache = createTopResultsCache(1);
  cache.set("a", 1, "one");
  assert.strictEqual(cache.get("a", 1), "one");
  assert.strictEqual(cache.get("a", 2), null);
  cache.set("b", 1, "two");
  assert.strictEqual(cache.get("a", 1), null);
});

test("time cutoffs split finished solves into fifths and skip DNFs", () => {
  const solves = Array.from({ length: 101 }, (_, i) => ({ ms: 5000 + (100 - i) * 10 }));
  assert.deepStrictEqual(computeTimeCutoffs([...solves, { ms: null }]), [5200, 5400, 5600, 5800]);
  assert.deepStrictEqual(computeTimeCutoffs([{ ms: 9000 }]), [9000, 9000, 9000, 9000]);
  assert.deepStrictEqual(computeTimeCutoffs([{ ms: null }]), []);
});
