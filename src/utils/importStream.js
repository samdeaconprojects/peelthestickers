// Incremental readers for import files. Text goes in a piece at a time and rows come out as they
// complete, so a file is never held as one string (browsers cap a string at about 512 MB) and
// never exists as one giant parsed object.

// Containers that hold solves are walked into; anything else is read as one value.
const SESSION_KEY = /^session\d+$/;
const shouldDescend = (path, isArray) => {
  if (path === "") return true;
  if (isArray) {
    return path === "solves" || path === "data.sessions" || path === "data.sessions[].solves" || SESSION_KEY.test(path);
  }
  return path === "data" || path === "data.sessions[]";
};

const QUOTE = 34;
const BACKSLASH = 92;
const OPEN_ARRAY = 91;
const CLOSE_ARRAY = 93;
const OPEN_OBJECT = 123;
const CLOSE_OBJECT = 125;
const COMMA = 44;
const COLON = 58;

/**
 * Reads the JSON shapes imports come in: a csTimer export ({ session1: [...], properties }),
 * a PTS export ({ data: { sessions: [{ session, solves }] } }), { solves: [...] } or a bare array.
 *   onValue(path, value) - each solve row and each other value. Paths look like "session3[]",
 *                          "data.sessions[].solves[]", "[]", "properties".
 *   onEnter(path) / onExit(path) - around each container that is walked into.
 */
export function createJsonReader({ onValue, onEnter = () => {}, onExit = () => {} }) {
  const stack = [];
  let frame = null;
  let done = false;
  let capture = null; // the value being read: { isKey, box, depth, inString, escaped, text }

  const fail = () => {
    throw new Error("This file isn't valid JSON. Try exporting it again.");
  };

  const parse = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return fail();
    }
  };

  const enter = (path, isArray) => {
    frame = { path, isArray, itemPath: `${path}[]`, key: null, needColon: false };
    stack.push(frame);
    onEnter(path, isArray);
  };

  const exit = () => {
    const { path } = stack.pop();
    frame = stack[stack.length - 1] || null;
    if (frame) frame.key = null;
    else done = true;
    onExit(path);
  };

  const finishCapture = (text) => {
    const { isKey } = capture;
    capture = null;
    if (isKey) {
      frame.key = parse(text);
      frame.needColon = true;
      return;
    }
    const path = frame ? (frame.isArray ? frame.itemPath : frame.path ? `${frame.path}.${frame.key}` : frame.key) : "";
    if (frame) frame.key = null;
    else done = true;
    onValue(path, parse(text));
  };

  // Reads on through the captured value; returns the index after it, or the end of the text.
  const continueCapture = (text, from) => {
    const c = capture;
    let i = from;
    for (; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (c.inString) {
        if (c.escaped) c.escaped = false;
        else if (code === BACKSLASH) c.escaped = true;
        else if (code === QUOTE) {
          c.inString = false;
          if (c.depth === 0) {
            finishCapture(c.text + text.slice(from, i + 1));
            return i + 1;
          }
        }
      } else if (code === QUOTE) c.inString = true;
      else if (code === OPEN_ARRAY || code === OPEN_OBJECT) c.depth += 1;
      else if (code === CLOSE_ARRAY || code === CLOSE_OBJECT) {
        if (c.depth === 0) {
          // A number, true, false or null ends where its container does.
          finishCapture(c.text + text.slice(from, i));
          return i;
        }
        c.depth -= 1;
        if (c.depth === 0) {
          finishCapture(c.text + text.slice(from, i + 1));
          return i + 1;
        }
      } else if (c.depth === 0 && (code === COMMA || code <= 32)) {
        finishCapture(c.text + text.slice(from, i));
        return i;
      }
    }
    c.text += text.slice(from);
    return i;
  };

  const beginCapture = (isKey) => {
    capture = { isKey, depth: 0, inString: false, escaped: false, text: "" };
  };

  return {
    push(text) {
      let i = 0;
      while (i < text.length && !done) {
        if (capture) {
          i = continueCapture(text, i);
          continue;
        }
        const code = text.charCodeAt(i);
        if (code <= 32 || code === 0xfeff || (frame && code === COMMA)) {
          i += 1;
          continue;
        }
        if (frame && !frame.isArray) {
          if (code === CLOSE_OBJECT) {
            exit();
            i += 1;
            continue;
          }
          if (frame.key === null) {
            if (code !== QUOTE) fail();
            beginCapture(true);
            continue;
          }
          if (frame.needColon) {
            if (code !== COLON) fail();
            frame.needColon = false;
            i += 1;
            continue;
          }
        } else if (frame && code === CLOSE_ARRAY) {
          exit();
          i += 1;
          continue;
        }

        if (code === OPEN_ARRAY || code === OPEN_OBJECT) {
          const isArray = code === OPEN_ARRAY;
          const path = !frame ? "" : frame.isArray ? frame.itemPath : frame.path ? `${frame.path}.${frame.key}` : frame.key;
          if (shouldDescend(path, isArray)) {
            enter(path, isArray);
            i += 1;
            continue;
          }
        } else if (code === CLOSE_ARRAY || code === CLOSE_OBJECT || code === COLON) fail();
        beginCapture(false);
      }
    },
    end() {
      if (!done) {
        throw new Error("This file ends partway through. It may not have finished downloading; export it again.");
      }
    },
  };
}

/** Splits delimited text into rows of trimmed cells, honouring quoted cells ("" escapes, newlines). */
export function createDelimitedReader(delimiter, onRow) {
  const delimiterCode = delimiter.charCodeAt(0);
  let row = [];
  let cell = "";
  let inQuotes = false;
  let quoteSeen = false; // a quote inside a quoted cell: an escape if another follows, else the end

  const endCell = () => {
    row.push(cell.trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value !== "")) onRow(row);
    row = [];
  };

  return {
    push(text) {
      let start = 0;
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (quoteSeen) {
          quoteSeen = false;
          if (code === QUOTE) {
            start = i; // keeps this quote as text
            continue;
          }
          inQuotes = false;
          start = i;
        }
        if (inQuotes) {
          if (code === QUOTE) {
            cell += text.slice(start, i);
            quoteSeen = true;
          }
        } else if (code === delimiterCode || code === 10) {
          cell += text.slice(start, i);
          start = i + 1;
          if (code === 10) endRow();
          else endCell();
        } else if (code === QUOTE && (cell + text.slice(start, i)).trim() === "") {
          cell = "";
          inQuotes = true;
          start = i + 1;
        }
      }
      if (!quoteSeen) cell += text.slice(start);
    },
    end() {
      endRow();
    },
  };
}

/** Splits text into lines. */
export function createLineReader(onLine) {
  let rest = "";
  return {
    push(text) {
      const lines = (rest + text).split(/\r?\n/);
      rest = lines.pop();
      lines.forEach(onLine);
    },
    end() {
      if (rest) onLine(rest);
      rest = "";
    },
  };
}
