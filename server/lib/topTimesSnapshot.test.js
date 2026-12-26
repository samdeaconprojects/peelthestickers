const test = require("node:test");
const assert = require("node:assert");
const {
  SNAPSHOT_FORMAT,
  JOURNAL_MAX_CHANGES,
  startSolveHistory,
  nextSolveHistory,
  journalKeysForMutation,
  changedKeysSince,
  compareKeys,
  planRefresh,
  packSolves,
  unpackSolves,
  splitKeyRanges,
} = require("./topTimesSnapshot");

const solveAt = (n, ms = 10000 + n, id = "a") => {
  const at = new Date(Date.UTC(2026, 0, 1) + n * 60000).toISOString();
  return { key: `${at}#${id}`, sk: `SOLVE#${at}#${id}`, at, sessionID: "main", ms, penalty: "" };
};

// Same steps as refreshTopTimesSnapshot in server.js, over an in-memory "table".
function refresh(saved, stats, table) {
  const keys = changedKeysSince(saved.meta, stats);
  if (!keys) return null;
  const { kept, reread, readAfter } = planRefresh(saved.solves, keys);
  const current = table.filter((s) => reread.includes(s.key));
  return [...kept, ...current].sort(compareKeys).concat(table.filter((s) => !readAfter || s.key > readAfter));
}

function createScope() {
  const scope = { table: [], stats: { StatsVersion: 1, LastSolveAt: null, SolveHistory: startSolveHistory(1) } };
  scope.mutate = (removed, added) => {
    scope.table = scope.table.filter((s) => s.key !== removed?.key).concat(added || []).sort(compareKeys);
    const version = scope.stats.StatsVersion + 1;
    const keys = journalKeysForMutation({ removed, added, lastSolveAt: scope.stats.LastSolveAt });
    scope.stats = {
      StatsVersion: version,
      LastSolveAt: scope.table[scope.table.length - 1]?.at || null,
      SolveHistory: nextSolveHistory(scope.stats, version, keys),
    };
  };
  scope.save = () => ({
    solves: scope.table,
    meta: { Format: SNAPSHOT_FORMAT, Version: scope.stats.StatsVersion, Epoch: scope.stats.SolveHistory.epoch },
  });
  return scope;
}

test("a refreshed copy always matches the solves after random adds, edits, moves and deletes", () => {
  let refreshed = 0;
  for (let run = 0; run < 300; run += 1) {
    const scope = createScope();
    let clock = 100;
    const pick = () => scope.table[Math.floor(Math.random() * scope.table.length)];
    for (let i = 0; i < 20; i += 1) scope.mutate(null, solveAt((clock += 2)));
    const saved = scope.save();
    for (let i = 0; i < 60; i += 1) {
      const roll = Math.random();
      const id = `x${run}-${i}`;
      if (roll < 0.4 || !scope.table.length) scope.mutate(null, solveAt((clock += 2), 5000, id));
      else if (roll < 0.5) scope.mutate(null, solveAt(Math.floor(Math.random() * clock), 5000, id));
      else if (roll < 0.65) scope.mutate(pick(), null);
      else if (roll < 0.75) scope.mutate(scope.table[scope.table.length - 1], null);
      else if (roll < 0.9) {
        const old = pick();
        scope.mutate(old, { ...old, ms: null, penalty: "DNF" });
      } else scope.mutate(pick(), solveAt(Math.floor(Math.random() * clock), 6000, id));

      const result = refresh(saved, scope.stats, scope.table);
      if (!result) continue;
      refreshed += 1;
      assert.deepStrictEqual(result, scope.table);
    }
  }
  assert.ok(refreshed > 5000);
});

test("new solves and tag-only edits need no journal entry", () => {
  const solve = solveAt(5);
  assert.deepStrictEqual(journalKeysForMutation({ added: solve, lastSolveAt: solveAt(4).at }), []);
  assert.deepStrictEqual(journalKeysForMutation({ added: solve, lastSolveAt: solve.at }), [solve.key]);
  assert.deepStrictEqual(journalKeysForMutation({ removed: solve, added: { ...solve } }), []);
});

test("a copy is dropped after a recompute, a journal overflow or a write that kept no journal", () => {
  const scope = createScope();
  for (let i = 0; i < 100; i += 1) scope.mutate(null, solveAt(i));
  const { meta } = scope.save();
  assert.deepStrictEqual(changedKeysSince(meta, scope.stats), []);

  const recomputed = { StatsVersion: 200, SolveHistory: startSolveHistory(200) };
  assert.strictEqual(changedKeysSince(meta, recomputed), null);
  // Older server code spreads the previous row, so the field survives but its version doesn't move.
  assert.strictEqual(changedKeysSince(meta, { ...scope.stats, StatsVersion: scope.stats.StatsVersion + 1 }), null);

  for (let i = 0; i <= JOURNAL_MAX_CHANGES; i += 1) scope.mutate(scope.table[0], null);
  assert.strictEqual(changedKeysSince(meta, scope.stats), null);
  assert.deepStrictEqual(changedKeysSince(scope.save().meta, scope.stats), []);
});

test("rows from before the journal match only their exact version", () => {
  const meta = { Format: SNAPSHOT_FORMAT, Version: 7, Epoch: null };
  assert.deepStrictEqual(changedKeysSince(meta, { StatsVersion: 7 }), []);
  assert.strictEqual(changedKeysSince(meta, { StatsVersion: 8 }), null);
  assert.strictEqual(changedKeysSince(meta, { StatsVersion: 7, SolveHistory: startSolveHistory(7) }), null);
});

test("packing round-trips, and adding a solve changes only the last chunk", async () => {
  const solves = Array.from({ length: 12000 }, (_, i) => solveAt(i, i % 50 ? 9000 + i : null));
  const chunks = await packSolves(solves);
  assert.strictEqual(chunks.length, 3);
  assert.deepStrictEqual(await unpackSolves(chunks.map((c) => c.data)), solves);

  const grown = await packSolves([...solves, solveAt(12000)]);
  assert.deepStrictEqual(grown.slice(0, 2).map((c) => c.id), chunks.slice(0, 2).map((c) => c.id));
  assert.notStrictEqual(grown[2].id, chunks[2].id);
});

test("key ranges cover every key once, whatever the dates", () => {
  const inRange = (key, { from, to }) => (!from || key >= from) && (!to || key <= to);
  const solves = Array.from({ length: 500 }, (_, i) => solveAt(i));
  const ranges = splitKeyRanges(solves[0].at, solves[499].at, 24);
  assert.strictEqual(ranges.length, 24);
  for (const { key } of solves) assert.strictEqual(ranges.filter((r) => inRange(key, r)).length, 1);
  assert.deepStrictEqual(splitKeyRanges(null, null, 24), [{ from: null, to: null }]);
  assert.deepStrictEqual(splitKeyRanges(solves[0].at, solves[0].at, 24), [{ from: null, to: null }]);
});
