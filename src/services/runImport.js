import { cancelImportJob, createImportJob, queueImportJob, stageImportChunk } from "./importJobs";
import { createSession } from "./createSession";

const UPLOADS_AT_ONCE = 3;

const slugify = (name) =>
  String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-_]/g, "");

// Staging a chunk again is harmless, so a dropped request is safe to repeat; ride out a dropped
// connection or a busy server for about two minutes.
async function stageWithRetry(userID, jobID, body) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await stageImportChunk(userID, jobID, body);
    } catch (err) {
      const status = Number(err?.status);
      const retryable = err?.isNetworkError || !status || status >= 500 || status === 429;
      if (!retryable || attempt >= 6) throw err;
      await new Promise((resolve) => setTimeout(resolve, Math.min(30000, 2000 * 2 ** attempt)));
    }
  }
}

// A destination is { sessionID, name?, opts? } for that session (created under that ID when a name
// comes with it and it's missing) or { name } for the event's session with that name, new or not.
async function resolveSessionID(userID, { event, destination }, sessionsList, position) {
  const sessions = (sessionsList || []).filter(
    (session) => String(session?.Event || "").toUpperCase() === event
  );
  const { sessionID, name, opts } = destination || {};
  if (sessionID) {
    const exists = sessions.some((session) => String(session?.SessionID || "main") === sessionID);
    if (!exists && name && sessionID !== "main") await createSession(userID, event, sessionID, name, opts || {});
    return sessionID;
  }
  const wanted = String(name || "").trim();
  if (!wanted) return "main";
  const existing = sessions.find(
    (session) =>
      String(session?.SessionName || session?.Name || "").trim().toLowerCase() === wanted.toLowerCase()
  );
  if (existing) return String(existing.SessionID || "main");
  const newID = `import_${slugify(wanted)}_${Date.now()}${position}`;
  await createSession(userID, event, newID, wanted);
  return newID;
}

/**
 * Uploads an import that `reader` has loaded, to where `plan` ({ choices, tags }) says, and queues
 * it. The server writes the solves on its own from there (about 170 a second on DynamoDB), so the
 * page can close; ImportBanner shows the progress. Nothing is imported unless every chunk arrives.
 */
export async function runImport({ userID, reader, plan, format, sessionsList, onProgress = () => {} }) {
  const prepared = await reader.prepare(plan);
  const { total, groups, chunks } = prepared;

  // Before anything is created: this is what turns down an import over the user's allowance.
  const created = await createImportJob({
    userID,
    format,
    totalSolves: total,
    totalChunks: chunks.length,
    label: `Import ${format}`,
  });
  const jobID = created?.job?.jobID;
  if (!jobID) throw new Error("The import couldn't be started. Try again.");

  let uploaded = 0;
  try {
    const sessionIDs = [];
    for (const [position, group] of groups.entries()) {
      sessionIDs.push(await resolveSessionID(userID, group, sessionsList, position));
    }

    onProgress({ uploaded, total });
    let next = 0;
    let failed = false;
    const uploadChunks = async () => {
      while (!failed && next < chunks.length) {
        const index = next++;
        try {
          const { body, count } = await reader.chunk(index, sessionIDs);
          await stageWithRetry(userID, jobID, body);
          uploaded += count;
          onProgress({ uploaded, total });
        } catch (err) {
          failed = true;
          throw err;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOADS_AT_ONCE, chunks.length) }, uploadChunks));
    await queueImportJob(userID, jobID, chunks.length);
  } catch (err) {
    // Drops what was uploaded. If this fails too, the server clears it after a day.
    cancelImportJob(userID, jobID).catch(() => {});
    throw new Error(
      `The upload stopped after ${uploaded.toLocaleString()} of ${total.toLocaleString()} solves: ${
        err?.message || "upload failed"
      }. Nothing was imported, so it's safe to try again.`
    );
  }

  window.dispatchEvent(new CustomEvent("pts:import-queued", { detail: { jobID } }));
  return { jobID, ...prepared };
}
