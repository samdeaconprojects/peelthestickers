// A saved, compact copy of one scope's solves (session or event), so ranking its
// averages doesn't re-read every solve. It is brought up to date from a short
// journal of edits kept on the scope's stats row, plus any solves added at the end.

const crypto = require("crypto");
const zlib = require("zlib");
const { promisify } = require("util");

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const SNAPSHOT_FORMAT = 1;
// About 200 KB packed; an item can hold 400 KB.
const SNAPSHOT_CHUNK_SOLVES = 5000;
const JOURNAL_MAX_CHANGES = 40;
// Rewrite the saved copy well before the journal can forget a change it needs.
const RESAVE_AFTER_CHANGES = 15;
const RESAVE_AFTER_NEW_SOLVES = 500;

// ---- Journal (stats row field `SolveHistory`) ----
// { epoch, version, floor, changes: [{ v, k }] }
// `version` always matches the row's StatsVersion; if it doesn't, the row was
// written by code that doesn't keep the journal and nothing in it can be trusted.
// `floor` is the newest version whose changes are no longer listed.

function startSolveHistory(version) {
  return { epoch: crypto.randomUUID(), version, floor: version, changes: [] };
}

function readSolveHistory(stats) {
  const history = stats?.SolveHistory;
  return history?.epoch && history.version === Number(stats?.StatsVersion) ? history : null;
}

function nextSolveHistory(prevStats, version, changedKeys) {
  const prev = readSolveHistory(prevStats);
  if (!prev) return startSolveHistory(version);
  const changes = [...prev.changes, ...changedKeys.map((k) => ({ v: version, k }))];
  let { floor } = prev;
  while (changes.length > JOURNAL_MAX_CHANGES) floor = changes.shift().v;
  return { epoch: prev.epoch, version, floor, changes };
}

// Sort keys a stats update must journal. A solve added after every other one
// needs no entry: refreshing always reads past the end of the saved copy.
function journalKeysForMutation({ removed = null, added = null, lastSolveAt = null }) {
  if (removed && added && removed.key === added.key) {
    const sameResult = removed.ms === added.ms && removed.penalty === added.penalty;
    return sameResult ? [] : [added.key];
  }
  const keys = [];
  if (removed) keys.push(removed.key);
  if (added && (removed || !lastSolveAt || String(added.at || "") <= String(lastSolveAt))) {
    keys.push(added.key);
  }
  return keys;
}

// Sort keys to re-read to bring a saved copy up to `stats`, or null when it
// can't be brought up to date and has to be rebuilt.
function changedKeysSince(meta, stats) {
  if (!meta || meta.Format !== SNAPSHOT_FORMAT) return null;
  const history = readSolveHistory(stats);
  if (!history) {
    return !meta.Epoch && meta.Version === Number(stats?.StatsVersion) ? [] : null;
  }
  if (meta.Epoch !== history.epoch || history.floor > meta.Version) return null;
  return [...new Set(history.changes.filter(({ v }) => v > meta.Version).map(({ k }) => k))];
}

// ---- Solves ----

const compareKeys = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

// Splits a refresh into what is still good (`kept`), the changed keys to re-read
// one by one, and the key to read everything after. That key has to come from an
// untouched saved solve: past it there can be new solves the journal doesn't list.
function planRefresh(solves, changedKeys) {
  const changed = new Set(changedKeys);
  const kept = changed.size ? solves.filter((solve) => !changed.has(solve.key)) : solves;
  const readAfter = kept[kept.length - 1]?.key || null;
  return { kept, reread: changedKeys.filter((key) => readAfter && key < readAfter), readAfter };
}

async function packSolves(solves) {
  const chunks = [];
  for (let i = 0; i < solves.length; i += SNAPSHOT_CHUNK_SOLVES) {
    const rows = solves
      .slice(i, i + SNAPSHOT_CHUNK_SOLVES)
      .map(({ key, sk, at, sessionID, ms, penalty }) => [key, sk, at, sessionID, ms, penalty]);
    const json = JSON.stringify(rows);
    // Named by content, so a chunk never changes and unchanged ones are kept.
    const id = crypto.createHash("sha256").update(json).digest("hex").slice(0, 24);
    chunks.push({ id, data: await gzip(json) });
  }
  return chunks;
}

async function unpackSolves(buffers) {
  const solves = [];
  for (const buffer of buffers) {
    for (const [key, sk, at, sessionID, ms, penalty] of JSON.parse(await gunzip(buffer))) {
      solves.push({ key, sk, at, sessionID, ms, penalty });
    }
  }
  return solves;
}

// Sort-key ranges covering everything, split evenly by time so they can be read
// side by side. A bound is a bare timestamp, which no real key ("<time>#<id>")
// equals, so neighbouring ranges can share it.
function splitKeyRanges(firstAt, lastAt, count) {
  const first = Date.parse(firstAt || "");
  const last = Date.parse(lastAt || "");
  const bounds = [];
  if (last > first) {
    for (let i = 1; i < count; i += 1) {
      const bound = new Date(first + ((last - first) * i) / count).toISOString();
      if (bound !== bounds[bounds.length - 1]) bounds.push(bound);
    }
  }
  return [...bounds, null].map((to, i) => ({ from: i ? bounds[i - 1] : null, to }));
}

module.exports = {
  SNAPSHOT_FORMAT,
  RESAVE_AFTER_CHANGES,
  RESAVE_AFTER_NEW_SOLVES,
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
};
