import { normalizeEventCode } from "./importParsers.js";

// Where each source found in an import file goes. A choice is { skip, event, destination, tags },
// and a destination is { sessionID, name?, opts? } or { name } (see services/runImport.js).

export const MAIN = { sessionID: "main" };

const FORMAT_LABELS = {
  cstimer: "csTimer export",
  "cstimer-csv": "csTimer session (CSV)",
  "cstimer-text": "csTimer session (text)",
  "pts-export": "PTS export",
  json: "JSON",
  csv: "Spreadsheet",
  lines: "List of times",
};
export const importFormatLabel = (format) => FORMAT_LABELS[format] || "File";

const sameName = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** The sessions a puzzle has, Main first (every puzzle has one, listed or not). */
export function sessionsForImport(sessionsList, event) {
  const out = [{ sessionID: "main", name: "Main" }];
  for (const session of sessionsList || []) {
    if (normalizeEventCode(session?.Event) !== event) continue;
    const sessionID = String(session?.SessionID || "main");
    const name = String(session?.SessionName || session?.Name || sessionID);
    if (sessionID === "main") out[0].name = name === "main" ? "Main" : name;
    else if (!out.some((other) => other.sessionID === sessionID)) out.push({ sessionID, name });
  }
  return out;
}

/** Its own session, under the name (or for a PTS export, the ID) it has in the file. */
export function ownDestination(source, event) {
  if (source.sessionID && event === source.event) {
    return { sessionID: source.sessionID, name: source.name, opts: source.opts || {} };
  }
  return source.name ? { name: source.name } : MAIN;
}

/**
 * People keep their history in Main, so that's where solves go unless told otherwise. A PTS export
 * goes back where it came from, and csTimer sessions for drilling last layers and the like stay on
 * their own: their times aren't solves of the whole puzzle and would wreck Main's averages.
 */
export function defaultChoice(source, fallbackEvent) {
  const event = source.event || source.guessedEvent || fallbackEvent;
  const own = source.sessionID || source.practice;
  return { skip: false, event, destination: own ? ownDestination(source, event) : MAIN, tags: {} };
}

/** The same choice for another puzzle: a session picked by ID belongs to the old one. */
export function withEvent(choice, source, event) {
  const { destination } = choice;
  const keeps = !destination.sessionID || destination.sessionID === "main";
  return { ...choice, event, destination: keeps ? destination : source.sessionID ? ownDestination(source, event) : MAIN };
}

/** The listed session a destination comes down to, or null when it will be a new one. */
export function matchSession(destination, sessions) {
  if (destination.sessionID) return sessions.find((s) => s.sessionID === destination.sessionID) || null;
  return sessions.find((s) => sameName(s.name, destination.name)) || null;
}

// About what one user's import gets on DynamoDB, stats included. Cube, color and method tags are
// stored on the solve; any other tag is one more write for each.
const SECONDS_PER_SOLVE = 0.0083;
const SECONDS_PER_TAG = 0.0014;
const TAGS_ON_THE_SOLVE = new Set(["CubeModel", "CrossColor", "Method"]);

export function estimateImportSeconds(rows) {
  return rows.reduce((sum, { count, tags }) => {
    const extra = Object.entries(tags || {}).filter(([field, value]) => value && !TAGS_ON_THE_SOLVE.has(field)).length;
    return sum + count * (SECONDS_PER_SOLVE + extra * SECONDS_PER_TAG);
  }, 0);
}

export function formatImportDuration(seconds) {
  if (seconds < 60) return "under a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours} hour${hours === 1 ? "" : "s"}`;
}
