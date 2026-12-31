import {
  createDelimitedRowReader,
  createLineRowReader,
  csTimerScrambleTypeInfo,
  delimiterFor,
  detectTextFormat,
  eventFromScramble,
  jsonTimeIsFractional,
  normalizeEventCode,
  readCsTimerRow,
  readCsTimerSessionData,
  readJsonRow,
  readPtsExportRow,
  readPtsExportSession,
} from "./importParsers.js";
import { createDelimitedReader, createJsonReader, createLineReader } from "./importStream.js";

// Reads a file into solves, sorts them into sources (one per session found in it), and once each
// source has a destination hands the solves over as upload chunks. A million solves have to fit in
// a browser tab, so there is one small object per solve and chunks are only built when asked for.
// In the app this runs in a Web Worker; see services/importReader.js.

const FILE_SLICE_BYTES = 4 * 1024 * 1024;
const HEAD_CHARS = 64 * 1024;
const SAMPLE_PER_SOURCE = 8;
const SCRAMBLES_TO_CHECK = 40;

// Undated solves go a second apart, in file order: just before the oldest dated solve from the
// same place, or from the start of 2000 when a csTimer session has no dates at all. (Stamping
// them "now" would put years-old solves among today's.) The stamps depend only on the file, so
// importing it again finds the same solves. The server takes a date before 2000 for a broken
// clock and replaces it, so the second case counts up from 2000, not back from it.
const UNDATED_START_MS = Date.UTC(2000, 0, 1);
const UNDATED_STEP_MS = 1000;

const cleanTags = (tags) =>
  Object.fromEntries(
    Object.entries(tags || {}).filter(([, value]) => value != null && String(value).trim() !== "")
  );

/**
 * Splits `count` solves into [from, to) ranges small enough for the API's JSON body limit.
 * Scrambles and notes are what vary, so a run of long notes gets smaller chunks.
 */
export function chunkRanges(count, sizeOf, { maxCount = 1500, maxChars = 6000000 } = {}) {
  const ranges = [];
  let from = 0;
  let chars = 0;
  for (let i = 0; i < count; i += 1) {
    const size = 300 + sizeOf(i);
    if (i > from && (i - from >= maxCount || chars + size > maxChars)) {
      ranges.push([from, i]);
      from = i;
      chars = 0;
    }
    chars += size;
  }
  if (count > from) ranges.push([from, count]);
  return ranges;
}

export function createImportEngine() {
  let solves = []; // { source, time, penalty, ms, scramble, note, tags, event }
  let sources = []; // { key, identity, name, event, ... }
  let dates = null; // Float64Array of ms per solve, undated ones filled in
  let order = null; // solve indexes by date
  let prepared = null;

  const reset = () => {
    solves = [];
    sources = [];
    dates = null;
    order = null;
    prepared = null;
  };

  // `identity` keeps solve stamps in one session independent of the others in the file. It is part
  // of what makes an imported solve the same solve next time, so it must not change.
  const addSource = (source) => {
    sources.push({ identity: "", name: "", event: null, practice: false, sessionID: null, opts: null, rank: 0, ...source });
    return sources.length - 1;
  };

  /* ------------------------------ READING ------------------------------ */

  const jsonImport = () => {
    let format = null;
    let properties = null;
    let sawRoot = false;
    const csTimerSources = new Map();
    const ptsSources = new Map();
    let bundle = null;
    const looseRows = [];

    const addCsTimerRows = (sessionKey, rows) => {
      for (const row of rows) {
        const solve = readCsTimerRow(row);
        if (!solve) continue;
        if (!csTimerSources.has(sessionKey)) {
          csTimerSources.set(sessionKey, addSource({ key: sessionKey, identity: sessionKey }));
        }
        solve.source = csTimerSources.get(sessionKey);
        solves.push(solve);
      }
    };

    const reader = createJsonReader({
      onEnter(path) {
        sawRoot = true;
        if (/^session\d+$/.test(path)) format = "cstimer";
        else if (path === "data.sessions") format = format || "pts-export";
        else if (path === "data.sessions[]") bundle = { session: null, first: solves.length };
      },
      onValue(path, value) {
        if (path === "[]" || path === "solves[]") {
          looseRows.push(value);
        } else if (path === "data.sessions[].solves[]") {
          const solve = readPtsExportRow(value);
          if (solve) solves.push(solve);
        } else if (path === "data.sessions[].session") {
          bundle.session = value;
        } else if (path === "properties") {
          properties = value;
        } else if (/^session\d+\[\]$/.test(path)) {
          addCsTimerRows(path.slice(0, -2), [value]);
        } else if (/^session\d+$/.test(path)) {
          // Older csTimer exports hold each session as a JSON string.
          format = "cstimer";
          if (typeof value !== "string") return;
          let rows = null;
          try {
            rows = JSON.parse(value);
          } catch {
            return;
          }
          if (Array.isArray(rows)) addCsTimerRows(path, rows);
        }
      },
      onExit(path) {
        if (path !== "data.sessions[]") return;
        const session = readPtsExportSession(bundle.session);
        for (let i = bundle.first; i < solves.length; i += 1) {
          const event = normalizeEventCode(solves[i].event || session.event);
          const key = `${event}|${session.sessionID}`;
          if (!ptsSources.has(key)) {
            ptsSources.set(
              key,
              addSource({ key, identity: session.sessionID, name: session.name, event, sessionID: session.sessionID, opts: session.opts })
            );
          }
          solves[i].source = ptsSources.get(key);
          solves[i].event = null;
        }
      },
    });

    return {
      push: reader.push,
      end() {
        reader.end();
        if (format === "cstimer") {
          const info = readCsTimerSessionData(properties);
          for (const source of sources) {
            const number = source.key.replace("session", "");
            const session = info[number];
            const type = session ? csTimerScrambleTypeInfo(session.scrType) : { event: null, practice: false };
            source.name = session?.name || `Session ${number}`;
            source.event = type.event;
            source.practice = type.practice;
            source.rank = session?.rank ?? Number(number);
          }
          return "cstimer";
        }
        if (format === "pts-export") return format;
        if (!sawRoot || !looseRows.length) {
          throw new Error("No solves found in this JSON. It should be a csTimer export, a PTS export, or a list of solves.");
        }
        const numbersAreSeconds = looseRows.some(jsonTimeIsFractional);
        addLooseSolves(looseRows, (row) => readJsonRow(row, { numbersAreSeconds }));
        return "json";
      },
    };
  };

  // Formats with no sessions of their own get one source per puzzle named in the rows.
  const looseSources = new Map();
  const addLooseSolve = (solve) => {
    const event = solve.event ? normalizeEventCode(solve.event) : "";
    if (!looseSources.has(event)) looseSources.set(event, addSource({ key: event || "all", event: event || null }));
    solve.source = looseSources.get(event);
    solve.event = null;
    solves.push(solve);
  };
  const addLooseSolves = (rows, read) => {
    for (const row of rows) {
      const solve = read(row);
      if (solve) addLooseSolve(solve);
    }
  };

  const delimitedImport = (firstLine) => {
    const readRow = createDelimitedRowReader();
    const reader = createDelimitedReader(delimiterFor(firstLine), (cells) => {
      const solve = readRow(cells);
      if (solve) addLooseSolve(solve);
    });
    return {
      push: reader.push,
      end() {
        reader.end();
        return readRow.isCsTimer ? "cstimer-csv" : "csv";
      },
    };
  };

  const lineImport = () => {
    const readLine = createLineRowReader();
    const reader = createLineReader((line) => readLine(line).forEach(addLooseSolve));
    return {
      push: reader.push,
      end() {
        reader.end();
        return readLine.isCsTimer ? "cstimer-text" : "lines";
      },
    };
  };

  /* ------------------------------ AFTER READING ------------------------------ */

  const fillDates = () => {
    const oldest = new Float64Array(sources.length).fill(Infinity);
    const undated = new Uint32Array(sources.length);
    for (const solve of solves) {
      if (solve.ms) oldest[solve.source] = Math.min(oldest[solve.source], solve.ms);
      else undated[solve.source] += 1;
    }

    dates = new Float64Array(solves.length);
    const now = Date.now();
    const seen = new Uint32Array(sources.length);
    solves.forEach((solve, i) => {
      if (solve.ms) {
        dates[i] = solve.ms;
        return;
      }
      const k = seen[solve.source]++;
      if (Number.isFinite(oldest[solve.source])) {
        dates[i] = oldest[solve.source] - (undated[solve.source] - k) * UNDATED_STEP_MS;
      } else if (/^session/.test(sources[solve.source].identity)) {
        dates[i] = UNDATED_START_MS + k * UNDATED_STEP_MS;
      } else {
        // Times typed or pasted without dates were most likely just done.
        dates[i] = now;
      }
    });

    order = new Uint32Array(solves.length);
    let sorted = true;
    for (let i = 0; i < order.length; i += 1) {
      order[i] = i;
      if (i && dates[i] < dates[i - 1]) sorted = false;
    }
    if (!sorted) order.sort((a, b) => dates[a] - dates[b] || a - b);
  };

  const describeSources = () => {
    const out = sources.map((source, index) => ({
      key: source.key,
      name: source.name,
      event: source.event,
      practice: source.practice,
      sessionID: source.sessionID,
      opts: source.opts,
      rank: source.rank,
      index,
      count: 0,
      undated: 0,
      first: null,
      last: null,
      sample: [],
      scrambles: [],
    }));
    for (const solve of solves) {
      const entry = out[solve.source];
      entry.count += 1;
      if (!solve.ms) entry.undated += 1;
      else {
        if (entry.first === null || solve.ms < entry.first) entry.first = solve.ms;
        if (entry.last === null || solve.ms > entry.last) entry.last = solve.ms;
      }
      if (entry.sample.length < SAMPLE_PER_SOURCE) {
        const { time, penalty, scramble, note, ms } = solve;
        entry.sample.push({ time, penalty, scramble: scramble.slice(0, 200), note: note.slice(0, 200), ms });
      }
      if (!entry.event && solve.scramble && entry.scrambles.length < SCRAMBLES_TO_CHECK) entry.scrambles.push(solve.scramble);
    }
    for (const entry of out) {
      // A session whose puzzle the file doesn't say: its scrambles usually do.
      const guesses = entry.scrambles.map(eventFromScramble);
      const guess = guesses.find(Boolean) || null;
      const agree = guess ? guesses.filter((g) => g === guess).length : 0;
      entry.guessedEvent = !entry.event && agree >= guesses.length * 0.8 ? guess : null;
      delete entry.scrambles;
    }
    return out.sort((a, b) => a.rank - b.rank || a.index - b.index).map(({ rank, index, ...entry }) => entry);
  };

  /**
   * Reads { file } or { text }. Resolves to { format, total, sources } where each source is
   * { key, name, event, guessedEvent, practice, sessionID, opts, count, undated, first, last, sample }.
   */
  const load = async ({ file = null, text = "" } = {}, onProgress = () => {}) => {
    reset();
    looseSources.clear();
    let reader = null;
    let head = ""; // held back until there's enough to tell the format by

    const push = (chunk, last = false) => {
      if (reader) {
        reader.push(chunk);
        return;
      }
      head += chunk;
      if (!last && head.length < HEAD_CHARS) return;
      const kind = detectTextFormat(head);
      if (kind === "empty") return;
      const body = head.replace(/^\uFEFF/, "").trimStart();
      head = "";
      if (kind === "json") reader = jsonImport();
      else if (kind === "csv") reader = delimitedImport(body.split(/\r?\n/, 1)[0]);
      else reader = lineImport();
      reader.push(body);
    };

    if (file) {
      const decoder = new TextDecoder("utf-8");
      for (let at = 0; at < file.size; at += FILE_SLICE_BYTES) {
        const bytes = await file.slice(at, at + FILE_SLICE_BYTES).arrayBuffer();
        push(decoder.decode(bytes, { stream: true }));
        onProgress({ done: Math.min(file.size, at + FILE_SLICE_BYTES), total: file.size, solves: solves.length });
      }
      push(decoder.decode(), true);
    } else push(String(text ?? ""), true);

    if (!reader) throw new Error(file ? "This file is empty." : "Paste something first.");
    const format = reader.end();
    if (!solves.length) {
      throw new Error(
        format === "cstimer" || format === "pts-export"
          ? "This export has no solves in it."
          : "No solves found. Check that each line or row starts with a time, or that a header row names the time column."
      );
    }
    fillDates();
    return { format, total: solves.length, sources: describeSources() };
  };

  /**
   * Settles where everything goes. `choices[sourceKey]` is { skip, event, destination, tags }, with
   * destination any JSON value; sources with the same event and destination are uploaded together.
   * Resolves to { total, repeats, groups: [{ event, destination, count }], chunks: [{ group, count }] }.
   */
  const prepare = async ({ choices = {}, tags = {} } = {}) => {
    if (!solves.length) throw new Error("Choose a file first.");
    const perSource = sources.map((source) => {
      const choice = choices[source.key] || {};
      const event = normalizeEventCode(choice.event || source.event);
      if (!choice.skip && !event) throw new Error(`Pick a puzzle for ${source.name || "these solves"} first.`);
      return {
        skip: !!choice.skip,
        event,
        destination: choice.destination ?? null,
        stampKey: `${event}|${source.identity}`,
        tags: { ...cleanTags(tags), ...cleanTags(choice.tags) },
      };
    });

    const groups = [];
    const groupByKey = new Map();
    const lastStamp = new Map();
    const stamps = new Float64Array(solves.length);
    const atThisDate = new Set();
    let date = NaN;
    let total = 0;
    let repeats = 0;

    for (const index of order) {
      const solve = solves[index];
      const plan = perSource[solve.source];
      if (plan.skip) continue;

      // The same solve twice in one file, e.g. in two csTimer sessions. Undated solves can't be
      // told apart from a repeat of the same time, so those all stay.
      if (dates[index] !== date) {
        date = dates[index];
        atThisDate.clear();
      }
      if (solve.ms) {
        const signature = `${plan.event}|${solve.time}|${solve.scramble}|${solve.note}|${solve.penalty || ""}`;
        if (atThisDate.has(signature)) {
          repeats += 1;
          continue;
        }
        atThisDate.add(signature);
      }

      // Solves from one session never share a stamp: later ones move on by a millisecond.
      const stamp = Math.max(date, (lastStamp.get(plan.stampKey) ?? -Infinity) + 1);
      lastStamp.set(plan.stampKey, stamp);
      stamps[index] = stamp;

      const groupKey = JSON.stringify([plan.event, plan.destination]);
      let group = groupByKey.get(groupKey);
      if (!group) {
        group = { event: plan.event, destination: plan.destination, indexes: [] };
        groupByKey.set(groupKey, group);
        groups.push(group);
      }
      group.indexes.push(index);
      total += 1;
    }
    if (!total) throw new Error("Every session is unticked, so there's nothing to import.");

    const chunks = groups.flatMap((group, g) =>
      chunkRanges(group.indexes.length, (i) => {
        const solve = solves[group.indexes[i]];
        return solve.scramble.length + solve.note.length;
      }).map(([from, to]) => ({ group: g, from, to }))
    );
    prepared = { groups, chunks, stamps, perSource };
    return {
      total,
      repeats,
      groups: groups.map(({ event, destination, indexes }) => ({ event, destination, count: indexes.length })),
      chunks: chunks.map(({ group, from, to }) => ({ group, count: to - from })),
    };
  };

  /** The solves of one prepared chunk, as the API takes them. `sessionIDs` is one per group. */
  const chunkSolves = (index, sessionIDs) => {
    const { groups, chunks, stamps, perSource } = prepared;
    const { group, from, to } = chunks[index];
    const { event, indexes } = groups[group];
    return indexes.slice(from, to).map((i) => {
      const solve = solves[i];
      return {
        time: solve.time,
        originalTime: solve.time,
        scramble: solve.scramble,
        event,
        penalty: solve.penalty,
        note: solve.note,
        datetime: new Date(stamps[i]).toISOString(),
        // Tags picked for the import win over ones already in the file.
        tags: { SolveSource: "Import", ...cleanTags(solve.tags), ...perSource[solve.source].tags },
        sessionID: sessionIDs[group],
      };
    });
  };

  return { load, prepare, chunkSolves };
}
