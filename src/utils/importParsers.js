// How each import format's rows read as solves. Reading the file itself is in importStream.js and
// putting an import together is in importEngine.js.

// csTimer keeps the puzzle on the session (properties.sessionData[n].opt.scrType), not on each solve.
const CSTIMER_SCRAMBLE_EVENTS = [
  [/^333oh$/, "333OH"],
  [/^333ni$/, "333BLD"],
  [/^333fm$/, "FMC"],
  [/^r3ni$/, "MBLD"],
  [/^444bld$/, "444BLD"],
  [/^555bld$/, "555BLD"],
  [/^333(o|noob)?$/, "333"],
  [/^222(so|o|3)?$/, "222"],
  [/^444(wca|m|yj)?$/, "444"],
  [/^555(wca)?$/, "555"],
  [/^666(wca|si|p|s)?$/, "666"],
  [/^777(wca|si|p|s)?$/, "777"],
  [/^mgm(p|o|c|so)$/, "MEGAMINX"],
  [/^pyr(so|o|m)$/, "PYRAMINX"],
  [/^skb(so|o)?$/, "SKEWB"],
  [/^(sqrs|sq1[ht])$/, "SQ1"],
  [/^clk(wca|wcab|o|c|e|nf)?$/, "CLOCK"],
  [/^fto(so)?$/, "FTO"],
];

// Scrambles for drilling part of a solve. Their times aren't solves of the whole puzzle.
const CSTIMER_PRACTICE_EVENTS = [
  [/^(edges|corners|[xz]?bl[ls]|[po]ll|[po]llx2|lsll2|ll|zbllx2|coll|cll|ell|2gll|zzll|eols|w?vls|f2l|eoline|eocross|easyx?c|sbrx|cmll|lse|lsemu|ttll|mt.+|nocache_333.+)$/, "333"],
  [/^222(eg|tc|ls|nb|easy)/, "222"],
  [/^(4edge|RrUu|444(ll|ell|edo|ct|ud|l8e|rl|poll|ppll).*)$/i, "444"],
  [/^5edge$/, "555"],
  [/^6edge$/, "666"],
  [/^7edge$/, "777"],
  [/^(minx2g|mlsll|mgm(pll|ll|s2l))$/, "MEGAMINX"],
  [/^pyr(l4e|top|4c|nb)$/, "PYRAMINX"],
  [/^skb(nb|ll|l6c)$/, "SKEWB"],
  [/^(sqrcsp|sq1(cpep|obl|pll))$/, "SQ1"],
  [/^fto(l3t|l4t|tcp|edge|cent|corn)/, "FTO"],
];

// Spellings other timers and spreadsheets use for the events PTS knows.
const EVENT_ALIASES = {
  "2X2": "222",
  "2X2X2": "222",
  "3X3": "333",
  "3X3X3": "333",
  "4X4": "444",
  "4X4X4": "444",
  "5X5": "555",
  "5X5X5": "555",
  "6X6": "666",
  "6X6X6": "666",
  "7X7": "777",
  "7X7X7": "777",
  "OH": "333OH",
  "3X3 OH": "333OH",
  "3X3OH": "333OH",
  "3BLD": "333BLD",
  "333BF": "333BLD",
  "3X3 BLD": "333BLD",
  "4BLD": "444BLD",
  "444BF": "444BLD",
  "5BLD": "555BLD",
  "555BF": "555BLD",
  "333MBF": "MBLD",
  "333MBLD": "MBLD",
  "333FM": "FMC",
  "FM": "FMC",
  "MINX": "MEGAMINX",
  "MEGA": "MEGAMINX",
  "PYRAM": "PYRAMINX",
  "PYRA": "PYRAMINX",
  "SKB": "SKEWB",
  "SQ-1": "SQ1",
  "SQUARE-1": "SQ1",
  "SQUARE1": "SQ1",
  "CLK": "CLOCK",
};

export const normalizeEventCode = (value) => {
  const code = String(value ?? "").trim().toUpperCase();
  return EVENT_ALIASES[code] || code;
};

// { event, practice } for a csTimer scramble type; event is null for puzzles PTS doesn't know.
export const csTimerScrambleTypeInfo = (scrType) => {
  const type = String(scrType ?? "").trim().toLowerCase();
  for (const [pattern, event] of CSTIMER_SCRAMBLE_EVENTS) {
    if (pattern.test(type)) return { event, practice: false };
  }
  for (const [pattern, event] of CSTIMER_PRACTICE_EVENTS) {
    if (pattern.test(type)) return { event, practice: true };
  }
  return { event: null, practice: false };
};

// The puzzle a scramble is for, from its notation, or null when it could be more than one.
export const eventFromScramble = (scramble) => {
  const text = String(scramble ?? "").trim();
  if (!text) return null;
  if (/\([-\d]+\s*,\s*[-\d]+\)/.test(text)) return "SQ1";
  if (/(^|\s)(UR|DR|DL|UL|ALL)\d[+-]/.test(text)) return "CLOCK";
  if (/(^|\s)[RD](\+\+|--)/.test(text)) return "MEGAMINX";

  const moves = text.split(/\s+/);
  if (moves.every((move) => /^[RLUB]'?$/i.test(move)) && moves.some((move) => /^[rlub]/.test(move))) return "PYRAMINX";
  if (!moves.every((move) => /^3?[RLUDFB]w?[2']?'?$/.test(move))) return null;
  const wide = moves.some((move) => move.includes("w"));
  if (moves.some((move) => move.startsWith("3"))) return moves.length > 90 ? "777" : "666";
  if (wide) return moves.length > 52 ? "555" : moves.length > 30 ? "444" : null;
  if (moves.length <= 12 && moves.every((move) => /^[RUF]/.test(move))) return "222";
  if (moves.length >= 15 && moves.length <= 30 && moves.some((move) => /^[DLB]/.test(move))) return "333";
  return null;
};

// Tells JSON, delimited text and plain lines apart from the start of a file or paste.
export const detectTextFormat = (head) => {
  const text = String(head || "").replace(/^\uFEFF/, "").trimStart();
  if (!text) return "empty";
  if (text[0] === "{" || text[0] === "[") return "json";

  const firstLine = text.split(/\r?\n/, 1)[0];
  if (firstLine.includes("\t")) return "csv";
  if (/[,;]/.test(firstLine) && /time|scramble|penalty|note|comment|date/i.test(firstLine)) return "csv";
  // headerless export: "12.34";"R U R' ...";"2020-01-01T10:00:00"
  if (/^"?(DNF\()?[\d:.]+\)?\+?"?\s*;/i.test(firstLine)) return "csv";
  return "lines";
};

const parseTimeToMs = (t) => {
  const s0 = String(t ?? "").trim();
  if (!s0) return null;

  // ms already? (only if looks like ms)
  if (/^\d+$/.test(s0)) {
    const n = Number(s0);
    if (Number.isFinite(n) && n >= 0) {
      // if user pasted ms
      if (n > 1000) return n;
      // if small integer seconds
      return n * 1000;
    }
  }

  // mm:ss.xx or h:mm:ss.xx
  if (s0.includes(":")) {
    const parts = s0.split(":").map((part) => (part.trim() === "" ? NaN : Number(part)));
    if (parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    const totalSeconds = parts.reduce((acc, n) => acc * 60 + n, 0);
    return Math.round(totalSeconds * 1000);
  }

  // seconds.xx
  const sec = Number(s0);
  if (!Number.isFinite(sec) || sec < 0) return null;
  return Math.round(sec * 1000);
};

// A written time, as timers print it: "9.31", "11.31+" (penalty included), "DNF", "DNF(9.31)".
// Returns the time without the penalty.
const parseTimeCell = (value) => {
  const text = String(value ?? "").trim();
  if (!text) return { ms: null, penalty: null };

  const dnf = text.match(/^DNF\s*(?:\((.*)\))?$/i);
  if (dnf) return { ms: parseTimeToMs(dnf[1]) ?? 0, penalty: "DNF" };

  if (text.endsWith("+")) {
    const withPenalty = parseTimeToMs(text.slice(0, -1));
    if (withPenalty == null) return { ms: null, penalty: null };
    return { ms: Math.max(0, withPenalty - 2000), penalty: "+2" };
  }

  return { ms: parseTimeToMs(text), penalty: null };
};

const normalizePenalty = (p) => {
  if (p == null) return null;
  const s = String(p).trim();
  if (!s) return null;
  if (s.toUpperCase() === "DNF") return "DNF";
  if (s === "+2" || s === "2") return "+2";
  if (s.toLowerCase() === "none" || s.toLowerCase() === "ok") return null;
  return s; // keep unknown strings if any
};

export const normalizeDate = (d) => {
  if (d == null) return null;
  if (typeof d === "number") {
    if (!Number.isFinite(d)) return null;
    // Unix seconds are ~1e9, Unix milliseconds are ~1e12.
    return Math.abs(d) >= 1e11 ? Math.round(d) : Math.round(d * 1000);
  }
  const s = String(d).trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return normalizeDate(Number(s));
  const dateOnlyMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return Date.UTC(
      Number(dateOnlyMatch[1]),
      Number(dateOnlyMatch[2]) - 1,
      Number(dateOnlyMatch[3]),
      12,
      0,
      0,
      0
    );
  }
  // "2025-10-01 17:12:59" is local time; some browsers only read it with the T.
  const dt = new Date(s.replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, "$1T"));
  if (Number.isFinite(dt.getTime())) return dt.getTime();
  return null;
};

const parseCsTimerComment = (commentRaw) => {
  const raw = String(commentRaw ?? "").trim();
  if (!raw) return { note: "", tags: {} };

  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const fromTags = parsed.tags && typeof parsed.tags === "object" ? parsed.tags : null;

      if (fromTags) {
        return {
          note: typeof parsed.note === "string" ? parsed.note : "",
          tags: { ...fromTags },
        };
      }

      const directTags = {};
      if (parsed.CubeModel != null) directTags.CubeModel = String(parsed.CubeModel);
      if (parsed.CrossColor != null) directTags.CrossColor = String(parsed.CrossColor);
      if (parsed.TimerInput != null) directTags.TimerInput = String(parsed.TimerInput);
      if (parsed.InputType != null && !directTags.TimerInput) {
        directTags.TimerInput = String(parsed.InputType);
      }

      if (Object.keys(directTags).length > 0) {
        return {
          note: typeof parsed.note === "string" ? parsed.note : "",
          tags: directTags,
        };
      }
    }
  } catch {
    // Non-JSON comments are treated as plain notes.
  }

  return { note: raw, tags: {} };
};

// Every reader below returns a solve as { time, penalty, ms, scramble, note, tags, event }, or null
// for a row that isn't one. `time` leaves out the penalty, `ms` is the date (0 when there is none),
// and `event` is null unless the row names its own puzzle.
const NO_TAGS = null;
const usableTags = (tags) =>
  tags && typeof tags === "object" && !Array.isArray(tags) && Object.keys(tags).length > 0 ? tags : NO_TAGS;

export const readCsTimerRow = (row) => {
  if (!Array.isArray(row)) return null;
  // row[0] is [penaltyMs, timeMs, ...phases]: 0 = clean, 2000 = +2, -1 = DNF. timeMs excludes it.
  const timePart = row[0];
  if (!Array.isArray(timePart) || typeof timePart[1] !== "number") return null;
  const time = timePart[1];
  if (!Number.isFinite(time) || time < 0) return null;
  const flag = Number(timePart[0]);
  const { note, tags } = parseCsTimerComment(typeof row[2] === "string" ? row[2] : "");
  return {
    time,
    penalty: flag < 0 ? "DNF" : flag > 0 ? "+2" : null,
    // Usually unix seconds; very old exports leave it out or store 0.
    ms: normalizeDate(row[3]) || 0,
    scramble: typeof row[1] === "string" ? row[1] : "",
    note,
    tags: usableTags(tags),
    event: null,
  };
};

// { sessionNumber: { name, scrType, rank } } from a csTimer export's properties.
export const readCsTimerSessionData = (properties) => {
  let data = properties?.sessionData;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }
  const out = {};
  for (const [number, info] of Object.entries(data && typeof data === "object" ? data : {})) {
    if (!info || typeof info !== "object") continue;
    const name = String(info.name ?? "").trim();
    out[number] = {
      // csTimer names a session after its number until it is renamed.
      name: name && name !== number ? name : `Session ${number}`,
      // A session with no scrType is csTimer's default, 3x3.
      scrType: String(info.opt?.scrType ?? "333"),
      rank: Number(info.rank) || Number(number) || 0,
    };
  }
  return out;
};

const dateOf = (s) =>
  normalizeDate(
    s?.datetime ??
      s?.DateTime ??
      s?.createdAt ??
      s?.CreatedAt ??
      s?.date ??
      s?.Date ??
      s?.timestamp ??
      s?.timestampMs ??
      s?.ts
  ) || 0;

const jsonTimeOf = (s) => s?.time ?? s?.ms ?? s?.Time ?? s?.TimeMs;

// Numbers in a JSON file are milliseconds unless one has decimals, which only seconds would have.
export const jsonTimeIsFractional = (s) => {
  const value = jsonTimeOf(s);
  return typeof value === "number" && !Number.isInteger(value);
};

export const readJsonRow = (s, { numbersAreSeconds = false } = {}) => {
  const readTime = (value) => {
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value < 0) return { ms: null, penalty: null };
      return { ms: numbersAreSeconds ? Math.round(value * 1000) : value, penalty: null };
    }
    return parseTimeCell(value);
  };
  const read = readTime(jsonTimeOf(s));
  if (read.ms == null) return null;

  const penalty = read.penalty || normalizePenalty(s?.penalty ?? s?.Penalty ?? null);
  const explicitRaw = readTime(
    s?.originalTime ?? s?.OriginalTime ?? s?.rawTimeMs ?? s?.RawTimeMs ?? null
  ).ms;
  return {
    // Without a separate raw time, a +2 solve's time is taken to include the penalty.
    time: explicitRaw ?? (penalty === "+2" && !read.penalty ? Math.max(0, read.ms - 2000) : read.ms),
    penalty,
    ms: dateOf(s),
    scramble: String(s?.scramble ?? s?.Scramble ?? ""),
    note: String(s?.note ?? s?.Note ?? ""),
    tags: usableTags(s?.tags ?? s?.Tags),
    event: s?.event ?? s?.Event ?? null,
  };
};

export const readPtsExportSession = (session) => {
  const s = session && typeof session === "object" ? session : {};
  const sessionID = String(s.SessionID || s.sessionID || "main").trim() || "main";
  return {
    event: String(s.Event || s.event || "").toUpperCase(),
    sessionID,
    name: String(s.SessionName || s.sessionName || s.Name || sessionID).trim() || sessionID,
    opts: {
      ...(String(s.SessionType || "").trim() ? { sessionType: String(s.SessionType).trim() } : {}),
      ...(Array.isArray(s.RelayLegs) ? { relayLegs: s.RelayLegs } : {}),
    },
  };
};

export const readPtsExportRow = (s) => {
  const rawTime =
    s?.rawTimeMs ??
    s?.RawTimeMs ??
    s?.originalTime ??
    s?.OriginalTime ??
    s?.time ??
    s?.Time ??
    s?.finalTimeMs ??
    s?.FinalTimeMs ??
    s?.ms;
  // PTS exports store every time in milliseconds.
  const ms = rawTime == null || rawTime === "" ? NaN : Number(rawTime);
  if (!Number.isFinite(ms) || ms < 0) return null;

  const penalty = normalizePenalty(s?.penalty ?? s?.Penalty ?? null);
  const explicitRaw = Number(s?.rawTimeMs ?? s?.RawTimeMs ?? s?.originalTime ?? s?.OriginalTime ?? NaN);
  return {
    time: Number.isFinite(explicitRaw) ? explicitRaw : penalty === "+2" ? Math.max(0, ms - 2000) : ms,
    penalty,
    ms: dateOf(s),
    scramble: String(s?.scramble ?? s?.Scramble ?? ""),
    note: String(s?.note ?? s?.Note ?? ""),
    tags: usableTags(s?.tags ?? s?.Tags),
    event: s?.event ?? s?.Event ?? null,
  };
};

export const delimiterFor = (firstLine) => {
  const countOf = (ch) => String(firstLine || "").split(ch).length - 1;
  return countOf("\t") > 0 ? "\t" : countOf(";") > countOf(",") ? ";" : ",";
};

// CSV / TSV / semicolon-separated, with a header row or as bare time;scramble;date columns.
// Returns a function that takes each row of cells in turn. `isCsTimer` turns true on it when the
// header is the one csTimer's "Export CSV" writes.
export const createDelimitedRowReader = () => {
  let columns = null;

  const readHeader = (cells) => {
    const headers = cells.map((h) => h.trim().toLowerCase());
    const idx = (...names) => {
      for (const name of names) {
        const i = headers.indexOf(name);
        if (i >= 0) return i;
      }
      return -1;
    };
    const found = {
      timeMs: idx("timems"),
      time: idx("time"),
      scramble: idx("scramble"),
      note: idx("note", "notes", "comment"),
      penalty: idx("penalty"),
      event: idx("event", "puzzle"),
      date: idx("datetime", "date", "createdat", "created_at", "timestampms", "timestamp", "ts"),
    };
    if (found.timeMs >= 0 || found.time >= 0) {
      read.isCsTimer = headers[0] === "no." && found.scramble >= 0;
      columns = found;
      return true;
    }
    columns = { ...found, time: 0, scramble: 1, date: 2 };
    return false;
  };

  const read = (cells) => {
    if (!columns && readHeader(cells)) return undefined;
    const cellAt = (i) => (i >= 0 ? String(cells[i] ?? "").trim() : "");

    const msCell = cellAt(columns.timeMs);
    const time =
      msCell !== "" && Number.isFinite(Number(msCell))
        ? { ms: Number(msCell), penalty: null }
        : parseTimeCell(cellAt(columns.time));
    if (time.ms == null || time.ms < 0) return null;

    const penalty = time.penalty || normalizePenalty(cellAt(columns.penalty) || null);
    return {
      // A +2 in the penalty column means the time column already includes it.
      time: penalty === "+2" && !time.penalty ? Math.max(0, time.ms - 2000) : time.ms,
      penalty,
      ms: normalizeDate(cellAt(columns.date) || null) || 0,
      scramble: cellAt(columns.scramble),
      note: cellAt(columns.note),
      tags: NO_TAGS,
      event: cellAt(columns.event) || null,
    };
  };
  read.isCsTimer = false;
  return read;
};

// One line of the text csTimer shows (and copies) for a session or an average:
//   12. (9.31+[comment])   R U R' ...   @2025-10-01 17:12:59
// Best and worst are in brackets, multi-phase times follow an "=", and everything after the time
// depends on the person's settings.
const CSTIMER_TEXT_LINE =
  /^\d+\.\s+(\()?((?:DNF(?:\([\d:.]+\))?)|[\d:.]+\+?)(?:=[\d:.+]+)?(?:\[(.*?)\])?\)?(?:\s{2,}(.*))?$/i;
const CSTIMER_TEXT_DATE = /\s*@(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}|N\/A)\s*$/;

// Plain lines: "time | scramble | note", csTimer's session text, or times separated by commas.
// Returns a function that takes each line and gives back the solves on it. `isCsTimer` turns true
// on it at the first csTimer line, and `skipped` counts lines that weren't solves.
export const createLineRowReader = () => {
  let open = null; // a csTimer solve whose scramble may go on over the next lines (megaminx)

  const solve = ({ ms, penalty }, extra = {}) => ({
    time: ms,
    penalty,
    ms: 0,
    scramble: "",
    note: "",
    tags: NO_TAGS,
    event: null,
    ...extra,
  });

  const takeDate = (target, text) => {
    const date = text.match(CSTIMER_TEXT_DATE);
    target.scramble = `${target.scramble}${target.scramble ? "\n" : ""}${text.replace(CSTIMER_TEXT_DATE, "").trim()}`;
    if (date) target.ms = normalizeDate(date[1]) || 0;
    open = date ? null : target;
  };

  const read = (rawLine) => {
    const line = String(rawLine || "").trim();
    if (!line) return [];

    const csTimer = line.match(CSTIMER_TEXT_LINE);
    if (csTimer) {
      const time = parseTimeCell(csTimer[2]);
      if (time.ms != null) {
        read.isCsTimer = true;
        const out = solve(time, { note: csTimer[3] || "" });
        takeDate(out, csTimer[4] || "");
        return [out];
      }
    }

    const parts = line.split("|").map((part) => part.trim());
    const time = parseTimeCell(parts[0]);
    if (time.ms != null) {
      open = null;
      return [solve(time, { scramble: parts[1] ?? "", note: parts.slice(2).join(" | ").trim() })];
    }

    // csTimer leaves out scrambles and dates when they're turned off: "9.31, (8.22), 10.11+, DNF".
    const list = line.split(/[,\s]+/).filter(Boolean).map((part) => parseTimeCell(part.replace(/^\((.*)\)$/, "$1")));
    if (list.length > 1 && list.every((item) => item.ms != null)) {
      open = null;
      return list.map((item) => solve(item));
    }

    if (open && /^[A-Za-z0-9+\-'()/,\s]+(@.*)?$/.test(line)) {
      takeDate(open, line);
      return [];
    }
    open = null;
    read.skipped += 1;
    return [];
  };
  read.isCsTimer = false;
  read.skipped = 0;
  return read;
};
