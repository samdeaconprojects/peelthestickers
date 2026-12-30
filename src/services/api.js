// src/services/api.js
import { reportNetworkFailure, reportNetworkSuccess } from "./connectivity.js";
import { getAuthToken, handleAuthExpired } from "./auth.js";
import { CLIENT_TAB_ID } from "./clientTab.js";

// If REACT_APP_API_BASE is set (e.g. "https://api.ptstimer.com"), use it.
// Otherwise, use relative URLs so CRA proxy works in dev.
const API_BASE = (process.env.REACT_APP_API_BASE || "").trim().replace(/\/+$/, "");
const LOG_API_REQUESTS = String(process.env.REACT_APP_LOG_API || "").toLowerCase() === "true";
let apiRequestCounter = 0;

async function parseResponse(res) {
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return res.json();
  const text = await res.text().catch(() => "");
  return { text };
}

export function toApiUrl(path) {
  if (!path) return API_BASE || "";
  // absolute passthrough
  if (path.startsWith("http://") || path.startsWith("https://")) return path;

  // IMPORTANT: if no base, return relative path (this is the old working behavior)
  if (!API_BASE) return path;

  // base + path
  return `${API_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

function shouldLogApiRequests() {
  if (LOG_API_REQUESTS) return true;
  if (typeof window === "undefined") return false;

  try {
    if (window.__PTS_LOG_API__ === true) return true;
    return window.localStorage?.getItem("pts.logApi") === "true";
  } catch {
    return false;
  }
}

function summarizeBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};

  const summary = {};

  if (body.userID) summary.userID = String(body.userID).trim();
  if (body.event || body.Event) summary.event = String(body.event || body.Event).trim();
  if (body.sessionID || body.SessionID) {
    summary.sessionID = String(body.sessionID || body.SessionID).trim();
  }
  if (body.solveRef) summary.solveRef = String(body.solveRef).trim();
  if (Array.isArray(body.solveRefs)) summary.solveRefs = body.solveRefs.length;
  if (Array.isArray(body.solveList)) summary.solveList = body.solveList.length;
  if (Array.isArray(body.comments)) summary.comments = body.comments.length;
  if (Array.isArray(body.updates)) summary.updates = body.updates.length;
  if (body.updates && typeof body.updates === "object" && !Array.isArray(body.updates)) {
    summary.updateKeys = Object.keys(body.updates).sort();
  }
  if (body.tags && typeof body.tags === "object") {
    summary.tagKeys = Object.keys(body.tags).sort();
  }

  return summary;
}

function summarizeData(data) {
  if (!data || typeof data !== "object") return {};

  const summary = {};
  if (Array.isArray(data.items)) summary.items = data.items.length;
  if (data.item && typeof data.item === "object") {
    summary.itemType = String(data.item.ItemType || data.item.type || "object");
  }
  if (data.lastKey) summary.hasMore = true;
  if (data.ok === true) summary.ok = true;

  return summary;
}

function logApiRequest(stage, meta) {
  if (!shouldLogApiRequests()) return;
  const prefix = stage === "error" ? "[api:error]" : "[api]";
  console.log(prefix, meta);
}

// Gzips a JSON body where the browser can (CompressionStream); the API inflates it. Import
// chunks shrink about 5x, which is most of an import's upload time on a slow connection.
async function gzipJson(value) {
  if (typeof CompressionStream === "undefined" || typeof Blob === "undefined") return null;
  try {
    const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

async function request(method, path, body, { gzip = false } = {}) {
  const url = toApiUrl(path);
  const requestID = `${method}-${Date.now()}-${++apiRequestCounter}`;
  const startedAt = Date.now();
  const options = {
    method,
    // X-PTS-Client lets this tab recognise (and skip) sync echoes of its own changes.
    headers: { Accept: "application/json", "X-PTS-Client": CLIENT_TAB_ID },
  };

  const token = getAuthToken();
  if (token) options.headers.Authorization = `Bearer ${token}`;

  if (typeof body !== "undefined") {
    options.headers["Content-Type"] = "application/json";
    const compressed = gzip ? await gzipJson(body ?? {}) : null;
    if (compressed) {
      options.headers["Content-Encoding"] = "gzip";
      options.body = compressed;
    } else {
      options.body = JSON.stringify(body ?? {});
    }
  }

  let res;
  try {
    res = await fetch(url, options);
  } catch (networkError) {
    // fetch() only rejects for network-level failures (offline, DNS
    // failure, connection reset, CORS block, timeout) - it never rejects
    // for HTTP error status codes. This is the real "we're offline" signal.
    const durationMs = Date.now() - startedAt;
    reportNetworkFailure();
    logApiRequest("error", {
      requestID,
      method,
      path,
      ok: false,
      durationMs,
      error: networkError?.message || "Network request failed",
      ...summarizeBody(body),
    });
    const err = new Error(networkError?.message || `${method} ${path} failed: network unreachable`);
    err.__apiLogged = true;
    err.isNetworkError = true;
    err.cause = networkError;
    throw err;
  }

  try {
    const data = await parseResponse(res);
    const durationMs = Date.now() - startedAt;

    logApiRequest(res.ok ? "done" : "error", {
      requestID,
      method,
      path,
      status: res.status,
      ok: res.ok,
      durationMs,
      ...summarizeBody(body),
      ...summarizeData(data),
    });

    if (!res.ok) {
      // The server itself can be reachable while whatever it depends on
      // (its database, an upstream API) isn't - e.g. running the backend
      // locally while your machine's internet is down: the browser reaches
      // localhost fine, but the server's AWS calls fail. It flags that case
      // with `upstreamUnreachable` so we still treat it as "can't save
      // right now" rather than a real rejection of the data.
      const upstreamUnreachable = data?.upstreamUnreachable === true;
      if (upstreamUnreachable) {
        reportNetworkFailure();
      } else {
        reportNetworkSuccess();
      }

      // An HTML body is a server's or proxy's own error page, not a message to show.
      const text = /^\s*</.test(data?.text || "") ? "" : data?.text;
      const msg = data?.error || text || `The server couldn't do that (error ${res.status}).`;
      const err = new Error(msg);
      err.__apiLogged = true;
      err.status = res.status;
      err.code = data?.code || null;
      // A stale or revoked token: drop it so the app returns to signed-out.
      // The sign-in routes answer 401 for bad credentials and must not do that.
      if (res.status === 401 && data?.code === "UNAUTHENTICATED") handleAuthExpired();
      if (upstreamUnreachable) err.isNetworkError = true;
      throw err;
    }

    // Reaching the server AND getting a successful response back proves
    // the connection (all the way through) is up.
    reportNetworkSuccess();

    return data;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (!error?.__apiLogged) {
      logApiRequest("error", {
        requestID,
        method,
        path,
        ok: false,
        durationMs,
        error: error?.message || "Unknown error",
        ...summarizeBody(body),
      });
    }
    throw error;
  }
}

export async function apiGet(path) {
  return request("GET", path);
}

export async function apiPost(path, body, options) {
  return request("POST", path, body, options);
}

export async function apiPut(path, body) {
  return request("PUT", path, body);
}

export async function apiDelete(path) {
  return request("DELETE", path);
}
