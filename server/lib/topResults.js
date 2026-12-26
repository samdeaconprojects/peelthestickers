// Ranked best singles and averages ("top 25 Ao5s") for one event or session.

const {
  getFinalTimeMs,
  normalizePenalty,
  getTrimCountForWindow,
  BEST_WINDOW_CONFIGS,
} = require("./ptsCore");

const TOP_RESULTS_MAX = 100;
// Averages up to this size carry their solve times, so a list can show them.
const MEMBER_TIMES_MAX_SIZE = 12;

const TOP_RESULT_KINDS = Object.freeze({
  single: Object.freeze({ key: "single", size: 1, kind: "single" }),
  ...Object.fromEntries(
    BEST_WINDOW_CONFIGS.map(({ kind, windowSize }) => {
      const key = `${kind === "mo3" ? "mo" : "ao"}${windowSize}`;
      return [key, Object.freeze({ key, size: windowSize, kind })];
    })
  ),
});

// The few fields ranking needs, so a 100k-solve scan doesn't hold whole items.
function toSlimSolve(item, sortKeyField = "GSI1SK") {
  const ms = getFinalTimeMs(item);
  return {
    key: String(item?.[sortKeyField] || ""),
    sk: String(item?.SK || ""),
    at: item?.CreatedAt || null,
    sessionID: item?.SessionID || null,
    ms: Number.isFinite(ms) ? ms : null,
    penalty: normalizePenalty(item?.Penalty) || "",
  };
}

// Counts and sums by time rank. "Sum of the k fastest" is a single descent, so
// a rolling Ao1000 costs O(log n) per solve instead of a 1000-item sort.
function createRankTree(size) {
  const counts = new Int32Array(size + 1);
  const sums = new Float64Array(size + 1);
  let topBit = 1;
  while (topBit * 2 <= size) topBit *= 2;

  return {
    add(rank, ms, sign) {
      for (let i = rank + 1; i <= size; i += i & -i) {
        counts[i] += sign;
        sums[i] += sign * ms;
      }
    },
    sumOfFastest(k, valueAtRank) {
      let pos = 0;
      let left = k;
      let sum = 0;
      for (let bit = topBit; bit > 0; bit >>= 1) {
        const next = pos + bit;
        if (next <= size && counts[next] <= left) {
          pos = next;
          left -= counts[next];
          sum += sums[next];
        }
      }
      // The remaining ones all share the next rank's time.
      return left > 0 ? sum + left * valueAtRank[pos] : sum;
    },
  };
}

// Value of every rolling window by start index; NaN where it is a DNF. Same
// rules as computeWindowAverageMs / computeWindowMeanMs in ptsCore.
function rollingWindowValues(solves, { size, kind }) {
  const windowCount = Math.max(0, solves.length - size + 1);
  const values = new Float64Array(windowCount).fill(NaN);
  if (!windowCount) return values;

  const times = solves.map((s) => s.ms);
  const valueAtRank = [...new Set(times.filter((ms) => ms != null))].sort((a, b) => a - b);
  if (!valueAtRank.length) return values;
  const rankOf = new Map(valueAtRank.map((ms, rank) => [ms, rank]));

  const trim = kind === "ao" ? getTrimCountForWindow(size) : 0;
  const counted = size - 2 * trim;
  const tree = createRankTree(valueAtRank.length);
  let dnfs = 0;

  for (let i = 0; i < times.length; i += 1) {
    if (times[i] == null) dnfs += 1;
    else tree.add(rankOf.get(times[i]), times[i], 1);

    if (i >= size) {
      const out = times[i - size];
      if (out == null) dnfs -= 1;
      else tree.add(rankOf.get(out), out, -1);
    }

    // DNFs sort slowest, so up to `trim` of them fall in the trimmed slots.
    if (i < size - 1 || dnfs > trim) continue;
    const sum =
      tree.sumOfFastest(trim + counted, valueAtRank) - (trim ? tree.sumOfFastest(trim, valueAtRank) : 0);
    values[i - size + 1] = Math.round(sum / counted);
  }

  return values;
}

function describeWindow(solves, start, size, value) {
  const first = solves[start];
  const last = solves[start + size - 1];
  const entry = {
    ms: value,
    startSolveSK: first.sk,
    startAt: first.at,
    endAt: last.at,
    sessionID: first.sessionID,
  };
  if (size === 1) entry.penalty = first.penalty;
  else if (size <= MEMBER_TIMES_MAX_SIZE) {
    entry.solves = solves.slice(start, start + size).map(({ sk, ms, penalty }) => ({ sk, ms, penalty }));
  }
  return entry;
}

// `solves` oldest first (slim). Returns { separate, rolling }: `rolling` ranks
// every window, so one hot streak can fill the list with near-copies of itself;
// `separate` takes the best, then the best sharing no solve with it, and so on.
function rankTopResults(solves, config, limit = TOP_RESULTS_MAX) {
  const { size } = config;
  const values = rollingWindowValues(solves, config);
  const order = [];
  for (let i = 0; i < values.length; i += 1) if (!Number.isNaN(values[i])) order.push(i);
  order.sort((a, b) => values[a] - values[b] || a - b);

  const describe = (start) => describeWindow(solves, start, size, values[start]);
  const rolling = order.slice(0, limit).map(describe);
  if (size === 1) return { separate: rolling, rolling };

  const used = new Uint8Array(solves.length);
  const separate = [];
  for (const start of order) {
    if (separate.length >= limit) break;
    // Windows are the same length, so an overlap always covers one of the ends.
    if (used[start] || used[start + size - 1]) continue;
    used.fill(1, start, start + size);
    separate.push(describe(start));
  }
  return { separate, rolling };
}

// The times that split a scope's finished solves into five equal groups, fastest
// first, for coloring a time against all of them. Empty without any.
function computeTimeCutoffs(solves) {
  const times = Float64Array.from(solves.filter((s) => s.ms != null), (s) => s.ms).sort();
  if (!times.length) return [];
  return [0.2, 0.4, 0.6, 0.8].map((share) => times[Math.floor(share * (times.length - 1))]);
}

// Ranks every kind from one read of the scope, giving other requests a turn
// between kinds.
async function rankAllTopResults(solves) {
  const out = { cutoffs: computeTimeCutoffs(solves) };
  for (const config of Object.values(TOP_RESULT_KINDS)) {
    out[config.key] = rankTopResults(solves, config);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return out;
}

// Small LRU of finished rankings. Entries are only good for the stats version
// they were built at, which every solve add, edit and delete bumps.
function createTopResultsCache(maxEntries = 50) {
  const entries = new Map();
  return {
    get(key, version) {
      const entry = entries.get(key);
      if (!entry || entry.version !== version) return null;
      entries.delete(key);
      entries.set(key, entry);
      return entry.results;
    },
    set(key, version, results) {
      entries.delete(key);
      entries.set(key, { version, results });
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    },
  };
}

module.exports = {
  TOP_RESULTS_MAX,
  TOP_RESULT_KINDS,
  toSlimSolve,
  rollingWindowValues,
  rankTopResults,
  computeTimeCutoffs,
  rankAllTopResults,
  createTopResultsCache,
};
