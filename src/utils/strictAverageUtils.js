import { calculateAverage } from "../components/TimeList/TimeUtils";

function getPenalty(solve) {
  return String(solve?.penalty ?? solve?.Penalty ?? "").toUpperCase();
}

function getSolveSource(solve) {
  return String(solve?.tags?.SolveSource || solve?.Tags?.SolveSource || "").trim().toUpperCase();
}

function getSolveNote(solve) {
  return String(solve?.note ?? solve?.Note ?? "").trim();
}

export function getAdjustedSolveTime(solve) {
  if (!solve) return "DNF";
  if (getPenalty(solve) === "DNF") return "DNF";

  const base =
    typeof solve?.originalTime === "number" && Number.isFinite(solve.originalTime)
      ? solve.originalTime
      : typeof solve?.rawTime === "number" && Number.isFinite(solve.rawTime)
      ? solve.rawTime
      : typeof solve?.rawTimeMs === "number" && Number.isFinite(solve.rawTimeMs)
      ? solve.rawTimeMs
      : typeof solve?.time === "number" && Number.isFinite(solve.time)
      ? solve.time
      : typeof solve?.finalTimeMs === "number" && Number.isFinite(solve.finalTimeMs)
      ? solve.finalTimeMs
      : null;

  if (!Number.isFinite(base)) return "DNF";
  if (getPenalty(solve) === "+2") return base + 2000;
  return base;
}

function computeWindowValue(solves, kind) {
  const adjusted = (Array.isArray(solves) ? solves : []).map(getAdjustedSolveTime);
  if (!adjusted.length) return null;

  if (kind === "mo3") {
    if (adjusted.some((value) => value === "DNF")) return null;
    const numeric = adjusted.filter((value) => typeof value === "number" && Number.isFinite(value));
    if (!numeric.length) return null;
    return numeric.reduce((sum, value) => sum + value, 0) / numeric.length;
  }

  const out = calculateAverage(adjusted, true)?.average;
  return typeof out === "number" && Number.isFinite(out) ? out : null;
}

function buildWcaRoundWindows(solves, size) {
  const input = Array.isArray(solves) ? solves : [];
  const groups = new Map();
  const out = [];

  for (let i = 0; i < input.length; i += 1) {
    const solve = input[i];
    const source = getSolveSource(solve);
    const note = getSolveNote(solve);

    if (source !== "WCA" || !note) continue;
    const existing = groups.get(note) || [];
    existing.push({ solve, index: i });
    groups.set(note, existing);
  }

  for (const items of groups.values()) {
    if (items.length < size) continue;
    for (let offset = 0; offset + size <= items.length; offset += size) {
      out.push({
        startIndex: items[offset].index,
        solves: items.slice(offset, offset + size).map((item) => item.solve),
      });
    }
  }

  return out;
}

function buildChunkedWindowsForRange(solves, size, startIndex = 0) {
  const input = Array.isArray(solves) ? solves : [];
  const out = [];

  for (let i = 0; i + size <= input.length; i += size) {
    out.push({
      startIndex: startIndex + i,
      solves: input.slice(i, i + size),
    });
  }

  return out;
}

export function getStrictWindowCandidates(solves, size) {
  const input = Array.isArray(solves) ? solves : [];
  const out = [];

  for (let i = 0; i < input.length; ) {
    const solve = input[i];
    const source = getSolveSource(solve);
    const note = getSolveNote(solve);

    if (source === "WCA" && note) {
      i += 1;
      continue;
    }

    let j = i + 1;
    while (j < input.length) {
      const next = input[j];
      if (getSolveSource(next) === "WCA" && getSolveNote(next)) break;
      j += 1;
    }

    for (const window of buildChunkedWindowsForRange(input.slice(i, j), size, i)) out.push(window);
    i = j;
  }

  for (const window of buildWcaRoundWindows(input, size)) out.push(window);
  return out;
}

export function findBestStrictWindow(solves, size, kind = "ao") {
  const candidates = getStrictWindowCandidates(solves, size);
  let best = null;

  for (const candidate of candidates) {
    const value = computeWindowValue(candidate.solves, kind);
    if (!Number.isFinite(value)) continue;

    if (!best || value < best.value) {
      best = {
        value,
        startIndex: candidate.startIndex,
        solves: candidate.solves,
      };
    }
  }

  return best;
}

// Trimmed positions (indexes into `solves`) of a strict window, so a list can
// show the counting/dropped solves the way WCA results do: "(8.12) 9.45 ...".
// Returns position -> "low" | "high" (which end of the average dropped it).
function getTrimmedSides(solves, kind) {
  const out = {};
  if (kind === "mo3") return out;
  const adjusted = (Array.isArray(solves) ? solves : []).map(getAdjustedSolveTime);
  const result = calculateAverage(adjusted, true);
  const trimmed = result?.trimmedIndexes || {};
  (trimmed.low || []).forEach((i) => {
    out[i] = "low";
  });
  (trimmed.high || []).forEach((i) => {
    out[i] = "high";
  });
  return out;
}

// Every non-overlapping window in order (oldest first), the view behind
// "how many sub-X averages did I actually get". Chunks start at solves[0], so
// they follow whatever range is in view. The trailing partial chunk comes back
// separately as `inProgress`.
export function buildStrictWindowList(solves, size, kind = "ao") {
  const input = Array.isArray(solves) ? solves : [];
  const n = Math.max(1, Number(size) || 0);

  const windows = getStrictWindowCandidates(input, n)
    .map((candidate) => {
      const value = computeWindowValue(candidate.solves, kind);
      return {
        startIndex: candidate.startIndex,
        solves: candidate.solves,
        value: Number.isFinite(value) ? value : null,
        isDnf: !Number.isFinite(value),
        trimmedSide: getTrimmedSides(candidate.solves, kind),
      };
    })
    .sort((a, b) => a.startIndex - b.startIndex);

  // Solves after the last whole chunk of the plain (non-WCA-round) run.
  const plainEnd = windows
    .filter((w) => !(getSolveSource(w.solves[0]) === "WCA" && getSolveNote(w.solves[0])))
    .reduce((end, w) => Math.max(end, w.startIndex + n), 0);
  const tail = input
    .slice(plainEnd)
    .filter((solve) => !(getSolveSource(solve) === "WCA" && getSolveNote(solve)));

  return {
    windows,
    inProgress: tail.length > 0 && tail.length < n ? { solves: tail, startIndex: plainEnd } : null,
  };
}

// Count how many windows land under each threshold (ms). DNF windows never count.
export function countStrictWindowsUnder(windows, thresholdsMs) {
  const values = (Array.isArray(windows) ? windows : [])
    .map((w) => w?.value)
    .filter((v) => Number.isFinite(v));
  return (Array.isArray(thresholdsMs) ? thresholdsMs : []).map((threshold) => ({
    threshold,
    count: values.filter((v) => v < threshold).length,
  }));
}

// A short ladder of round "sub X" marks spanning best -> around the median,
// stepped to suit the event's time scale (1s for 3x3, 5s for 4x4/5x5, ...).
export function pickSubThresholds(windows, maxSteps = 6) {
  const values = (Array.isArray(windows) ? windows : [])
    .map((w) => w?.value)
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  if (!values.length) return [];

  const best = values[0];
  const median = values[Math.floor((values.length - 1) / 2)];
  const step =
    best < 2000 ? 250 : best < 30000 ? 1000 : best < 90000 ? 5000 : best < 300000 ? 15000 : 60000;

  const out = [];
  let mark = Math.floor(best / step) * step + step;
  const end = Math.max(mark, Math.ceil(median / step) * step + step);
  while (mark <= end && out.length < maxSteps) {
    out.push(mark);
    mark += step;
  }
  return out;
}
