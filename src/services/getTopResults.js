import { apiGet } from "./api.js";

// Best N singles or averages for an event (or one of its sessions), fastest first.
export async function getTopResults(
  userID,
  { event, kind = "single", sessionID = "", limit = 25, overlap = false } = {}
) {
  const id = String(userID || "").trim();
  const ev = String(event || "").trim().toUpperCase();
  if (!id) throw new Error("getTopResults: userID required");
  if (!ev) throw new Error("getTopResults: event required");

  const params = new URLSearchParams({ event: ev, kind, limit: String(limit) });
  if (sessionID) params.set("sessionID", String(sessionID));
  if (overlap) params.set("overlap", "true");

  const out = await apiGet(`/api/topResults/${encodeURIComponent(id)}?${params.toString()}`);
  return Array.isArray(out?.items) ? out.items : [];
}

// The times that split all of a scope's solves into fifths, fastest first.
export async function getTimeCutoffs(userID, { event, sessionID = "" } = {}) {
  const params = new URLSearchParams({ event: String(event || "").toUpperCase() });
  if (sessionID) params.set("sessionID", String(sessionID));
  const out = await apiGet(`/api/topResults/${encodeURIComponent(userID)}/cutoffs?${params.toString()}`);
  return Array.isArray(out?.cutoffs) ? out.cutoffs : [];
}
