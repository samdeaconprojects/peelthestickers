// People search over an in-memory directory of every account's username, name
// and WCA ID. DynamoDB can't match part of a name without scanning, and one
// small row per account (10k accounts is a few MB) is cheap for the single
// process this app runs as.
//
// The directory only proposes candidates. The route loads each candidate's
// profile and applies their privacy settings before anything is returned, so a
// stale row can never show someone who has just hidden themselves.

const DEFAULT_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const MIN_QUERY_LENGTH = 2;

function searchKey(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeQuery(value) {
  return searchKey(value).replace(/^@+/, "").slice(0, 60);
}

function toDirectoryRow(profile) {
  const pk = String(profile?.PK || "");
  if (!pk.startsWith("USER#")) return null;
  const id = pk.slice(5);
  return {
    id,
    keys: Array.from(new Set([id, profile.Username, profile.Name].map(searchKey).filter(Boolean))),
    wcaKey: searchKey(profile.WCAID),
  };
}

// Lower is better; -1 is no match.
function matchRank(row, query) {
  let best = -1;
  for (const key of row.keys) {
    let rank = -1;
    if (key === query) rank = 0;
    else if (key.startsWith(query)) rank = 1;
    else if (key.split(/[\s._-]+/).some((word) => word.startsWith(query))) rank = 2;
    else if (query.length >= 3 && key.includes(query)) rank = 3;
    if (rank >= 0 && (best < 0 || rank < best)) best = rank;
  }
  return best;
}

// listUserIDs() -> every account; loadProfiles(ids) -> their PROFILE items
// (PK, Name, Username, WCAID are enough).
function createPeopleDirectory({
  listUserIDs,
  loadProfiles,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  now = Date.now,
}) {
  let rows = new Map();
  let loadedAt = 0;
  let loading = null;
  const dirty = new Set();

  async function refreshRows(ids, target) {
    const found = new Set();
    for (const profile of await loadProfiles(ids)) {
      const row = toDirectoryRow(profile);
      if (!row) continue;
      found.add(row.id);
      target.set(row.id, row);
    }
    for (const id of ids) if (!found.has(id)) target.delete(id);
  }

  async function loadAll() {
    const next = new Map();
    await refreshRows(await listUserIDs(), next);
    rows = next;
    loadedAt = now();
  }

  async function ensureFresh() {
    if (!loadedAt || now() - loadedAt > maxAgeMs) {
      if (!loading) {
        loading = loadAll().finally(() => {
          loading = null;
        });
      }
      // Only the first load is worth waiting for; later ones swap in when done.
      if (!loadedAt) await loading;
      else loading.catch((err) => console.warn("People directory reload failed:", err?.name || err));
    }
    if (dirty.size) {
      const ids = Array.from(dirty);
      dirty.clear();
      try {
        await refreshRows(ids, rows);
      } catch (err) {
        ids.forEach((id) => dirty.add(id));
        throw err;
      }
    }
  }

  // Candidates, best match first: [{ id, rank, viaWca }]. viaWca means only the
  // WCA ID matched, so the caller must check the person shows it.
  async function search(rawQuery, limit = 60) {
    const query = normalizeQuery(rawQuery);
    if (query.length < MIN_QUERY_LENGTH) return [];
    await ensureFresh();
    const out = [];
    for (const row of rows.values()) {
      const rank = matchRank(row, query);
      if (rank >= 0) out.push({ id: row.id, rank, viaWca: false });
      else if (row.wcaKey && row.wcaKey === query) out.push({ id: row.id, rank: 0, viaWca: true });
    }
    out.sort((a, b) => a.rank - b.rank || a.id.length - b.id.length || a.id.localeCompare(b.id));
    return out.slice(0, limit);
  }

  return {
    search,
    markDirty: (id) => {
      if (id) dirty.add(String(id));
    },
    size: () => rows.size,
  };
}

module.exports = {
  MIN_QUERY_LENGTH,
  searchKey,
  normalizeQuery,
  matchRank,
  toDirectoryRow,
  createPeopleDirectory,
};
