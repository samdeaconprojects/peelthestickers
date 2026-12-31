const express = require("express");
const crypto = require("crypto");
const os = require("os");
const zlib = require("zlib");
const { AsyncLocalStorage } = require("async_hooks");
require("dotenv").config();

const app = express();
const JSON_LIMIT = process.env.PTS_JSON_LIMIT || "10mb";
// gzip JSON responses (solve pages, stats, room state compress ~5-10x), which
// is most of the egress bill. Skips the SSE stream, which must flush each
// event as written. Set PTS_COMPRESSION=false when a proxy/CDN in front
// already compresses.
if (String(process.env.PTS_COMPRESSION || "true").toLowerCase() !== "false") {
  const compression = require("compression");
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) =>
        !String(req.path || "").startsWith("/api/notifications/stream") &&
        compression.filter(req, res),
    })
  );
}
app.use(express.json({ limit: JSON_LIMIT }));

const port = process.env.PORT || 5050;

const { DynamoDBClient, DescribeTableCommand } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  QueryCommand,
  BatchWriteCommand,
  BatchGetCommand,
} = require("@aws-sdk/lib-dynamodb");

const {
  nowIso,
  normalizeEvent,
  normalizeSessionID,
  getDayKey,
  getDayBucketTimeZone,
  normalizePenalty,
  minIsoTimestamp,
  planScopeExtremeReads,
  applyScopeExtremes,
  STRICT_WINDOW_VERSION,
  DAY_BUCKET_VERSION,
  CACHED_WINDOW_CONFIGS,
  parseSolveSK,
  normalizeTagIndexValue,
  normalizeAlgorithmTagValue,
  getRawTimeMs,
  getFinalTimeMs,
  buildDayBucketSK,
  buildDayBucketItem,
  mergeDayBucketSummaries,
  buildTagStatsSK,
  buildSolveTagSK,
  buildSolveItem,
  getSolveTagPairsFromItem,
  buildSolveTagItems,
  buildStatsFromSolves,
  buildTopWindowCandidatesFromSolves,
  getAllSolvesBySession,
  iterateQueryItems,
  iterateSolvesByDay,
  getLastNSolvesBySession,
  getLastNSolvesByEvent,
  getLastNSolvesByTag,
  recomputeSessionStats,
  recomputeEventStats,
  recomputeTagStats,
  putSolveAndTagItems,
  replaceSolveAndTagItems,
  deleteSolveAndTagItems,
  querySolvesBySparseTag,
  getSparseTagIndexConfig,
  buildSparseTagIndexPK,
} = require("./lib/ptsCore");

const {
  validateUsername,
  validatePassword,
  normalizeUsername,
  usernameKey,
  setTokensValidAfterLookup,
  hashPassword,
  verifyPassword,
  signToken,
  buildAuthMiddleware,
  userIDParamGuard,
  startsWithIgnoreCase,
  requireAdmin,
} = require("./lib/auth");
const {
  cleanIDList,
  getFollowing,
  getFollowers,
  getFollowRequests,
  normalizePrivacy,
  PRIVACY_VERSION,
  buildViewerAccess,
  sanitizeProfileForViewer,
} = require("./lib/visibility");
const { buildScopedSolvesQuery, buildResumeKey } = require("./lib/scopedSolvesQuery");
const {
  TOP_RESULTS_MAX,
  TOP_RESULT_KINDS,
  toSlimSolve,
  rankAllTopResults,
  createTopResultsCache,
} = require("./lib/topResults");
const {
  SNAPSHOT_FORMAT,
  RESAVE_AFTER_CHANGES,
  RESAVE_AFTER_NEW_SOLVES,
  nextSolveHistory,
  journalKeysForMutation,
  changedKeysSince,
  compareKeys,
  planRefresh,
  packSolves,
  unpackSolves,
  splitKeyRanges,
} = require("./lib/topTimesSnapshot");
const {
  getSharedMessageActorID,
  isConditionalCheckFailed,
  SHARED_RUN_FORMAT,
  sharedRunKey,
  sharedCellKey,
  sharedRoundKey,
  roundTimeAttribute,
  roundTimesFromItem,
  createEmptyStatsDelta,
  buildRoundTransitionDelta,
  isStatsDeltaEmpty,
  isInvalidDocumentPath,
  retryOnThrottle,
  buildStatsDeltaUpdates,
  buildStatsEnsureSteps,
} = require("./lib/sharedMessages");
const {
  DEFAULT_TTL_MS,
  createTtlCache,
  toLeaderboardRow,
  sortLeaderboardRows,
  buildLeaderboardView,
  spectatorPollMs,
} = require("./lib/liveRoomCache");
const { MAX_GROUP_MEMBERS, MAX_ROOM_MEMBERS, hasPlaceFor } = require("./lib/memberCaps");
const { createProfileCache, profileIDsFromWrite } = require("./lib/profileCache");
const { buildFeed, toProfileCard } = require("./lib/feed");
const { createRateLimiter, rateLimitMiddleware } = require("./lib/rateLimit");
const { createPeopleDirectory } = require("./lib/peopleSearch");
const { registerClubRoutes } = require("./lib/clubRoutes");
const { createAdminMetrics } = require("./lib/adminMetrics");
const {
  normalizeEmail,
  validateEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require("./lib/mailer");
const ALLOW_LEGACY_CLAIM =
  String(process.env.PTS_ALLOW_LEGACY_CLAIM || "false").toLowerCase() === "true";

// True when a caught error means we never got a real response from AWS -
// DNS failure, connection refused/reset, or a request that timed out
// waiting on the socket - as opposed to AWS actually answering with a
// service-level error (bad request, throttling, etc). Distinguishing this
// lets routes tell clients "try again, this wasn't your data's fault" so
// they can queue the write locally instead of discarding it. Most common
// when the server process itself has lost its path to the internet while
// still being reachable from the browser over localhost/LAN.
function isUpstreamNetworkError(err) {
  if (!err) return false;
  const code = err.code || err.cause?.code || err.$metadata?.cfId;
  const name = err.name || err.cause?.name || "";
  const message = String(err?.message || err?.cause?.message || "");

  const networkCodes = new Set([
    "ENOTFOUND",
    "ECONNREFUSED",
    "ECONNRESET",
    "EAI_AGAIN",
    "ETIMEDOUT",
    "ENETUNREACH",
    "EHOSTUNREACH",
  ]);
  if (networkCodes.has(code)) return true;
  if (name === "TimeoutError" || name === "NetworkingError") return true;

  // AWS SDK v3 requests that never reached AWS at all generally have no
  // $metadata.httpStatusCode - actual AWS service errors (ValidationException,
  // ResourceNotFoundException, throttling, etc) always carry one.
  if (err.$metadata && err.$metadata.httpStatusCode == null) return true;

  if (/fetch failed|getaddrinfo|network is unreachable/i.test(message)) return true;

  return false;
}

// 503 + upstreamUnreachable when the database couldn't be reached (the client
// treats that as "offline", not a rejection); plain 500 otherwise.
function sendServerError(res, err, message = "Server error") {
  if (isUpstreamNetworkError(err)) {
    return res.status(503).json({
      error: "Can't reach the database right now. Check your connection and try again.",
      upstreamUnreachable: true,
    });
  }
  return res.status(500).json({ error: message });
}

const REGION = process.env.AWS_REGION || "us-east-1";
const TABLE = process.env.PTS_TABLE || "PTSProd";
const USE_PK_SK = String(process.env.PTS_USE_PK_SK || "true").toLowerCase() === "true";
const ENABLE_SPARSE_TAG_READS =
  String(process.env.PTS_ENABLE_SPARSE_TAG_READS || "false").toLowerCase() === "true";
const ENABLE_DB_LOGS = String(process.env.PTS_LOG_DB || "false").toLowerCase() === "true";
const ENABLE_VERBOSE_DB_LOGS =
  String(process.env.PTS_LOG_DB_VERBOSE || "false").toLowerCase() === "true";
const DB_READ_COST_PER_MILLION = Number(process.env.PTS_DB_READ_COST_PER_MILLION || 0.25);
const DB_WRITE_COST_PER_MILLION = Number(process.env.PTS_DB_WRITE_COST_PER_MILLION || 1.25);
const FREE_IMPORT_SOLVE_LIMIT = Math.max(
  0,
  Number(process.env.PTS_FREE_IMPORT_SOLVE_LIMIT || 100000)
);
const PAID_IMPORT_SOLVE_LIMIT = Math.max(
  FREE_IMPORT_SOLVE_LIMIT,
  Number(process.env.PTS_PAID_IMPORT_SOLVE_LIMIT || 2000000)
);

// Without these, a request to an unreachable DynamoDB endpoint waits on the
// socket indefinitely, so routes (sign-in included) hang instead of failing.
// connectionTimeout covers the TCP/TLS handshake; requestTimeout is how long
// an open socket may sit idle waiting for AWS to respond.
const DDB_CONNECTION_TIMEOUT_MS = Math.max(
  0,
  Number(process.env.PTS_DDB_CONNECTION_TIMEOUT_MS || 3000)
);
const DDB_REQUEST_TIMEOUT_MS = Math.max(
  0,
  Number(process.env.PTS_DDB_REQUEST_TIMEOUT_MS || 15000)
);
const ddb = DynamoDBDocumentClient.from(
  new DynamoDBClient({
    region: REGION,
    requestHandler: {
      connectionTimeout: DDB_CONNECTION_TIMEOUT_MS,
      requestTimeout: DDB_REQUEST_TIMEOUT_MS,
    },
  }),
  {
    marshallOptions: { removeUndefinedValues: true },
  }
);
const dbMetricsStorage = new AsyncLocalStorage();
const adminMetrics = createAdminMetrics({ ddb, table: TABLE });
if (String(process.env.PTS_ADMIN_METRICS_DAILY || "true").toLowerCase() !== "false") {
  adminMetrics.startDailySnapshots();
}
const profileCache = createProfileCache({
  ttlMs: Math.max(0, Number(process.env.PTS_PROFILE_CACHE_MS || 5000)),
});
// Names people search matches against; profile writes refresh their row.
const peopleDirectory = createPeopleDirectory({
  listUserIDs: async () =>
    (
      await queryAllPages({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: { ":pk": "ADMIN#USERS" },
        ProjectionExpression: "UserID",
      })
    ).map((item) => item.UserID),
  loadProfiles: (ids) =>
    batchGetItems(
      ids.map((id) => ({ PK: `USER#${id}`, SK: "PROFILE" })),
      { projection: "PK, #n, Username, WCAID", names: { "#n": "Name" }, concurrency: 8 }
    ),
});
const notificationClientsByUser = new Map();
const SSE_KEEPALIVE_MS = 25000;

function writeSseEvent(res, eventName, payload) {
  if (!res || res.writableEnded) return;
  if (eventName) {
    res.write(`event: ${eventName}\n`);
  }
  res.write(`data: ${JSON.stringify(payload || {})}\n\n`);
}

function addNotificationClient(userID, res) {
  const id = crypto.randomUUID();
  const client = {
    id,
    res,
    keepAlive: setInterval(() => {
      if (res.writableEnded) return;
      res.write(": keepalive\n\n");
    }, SSE_KEEPALIVE_MS),
  };

  const existing = notificationClientsByUser.get(userID) || new Map();
  existing.set(id, client);
  notificationClientsByUser.set(userID, existing);
  return client;
}

function removeNotificationClient(userID, clientID) {
  const existing = notificationClientsByUser.get(userID);
  if (!existing) return;

  const client = existing.get(clientID);
  if (client?.keepAlive) clearInterval(client.keepAlive);
  existing.delete(clientID);

  if (existing.size === 0) {
    notificationClientsByUser.delete(userID);
  }
}

function publishNotification(userID, payload, eventName = "social") {
  const id = String(userID || "").trim();
  if (!id) return;

  const existing = notificationClientsByUser.get(id);
  if (!existing?.size) return;

  const envelope = {
    id: crypto.randomUUID(),
    sentAt: nowIso(),
    ...payload,
  };

  for (const [clientID, client] of existing.entries()) {
    if (!client?.res || client.res.writableEnded) {
      removeNotificationClient(id, clientID);
      continue;
    }
    writeSseEvent(client.res, eventName, envelope);
  }
}

// -------------------- Multi-device solve sync --------------------
// Tells the user's other open tabs/devices that their solves or sessions changed, so
// they update without a reload. Rides the existing per-user notification stream as
// "sync" events. The tab that made the change sends X-PTS-Client and ignores its own
// echo. New/edited solve items travel in the message so other devices don't need an
// extra read; deletes and bulk changes carry refs/scopes and the client refetches.
const SOLVE_SYNC_MAX_ITEMS = 50;
const SOLVE_SYNC_MAX_REFS = 500;

function solveSyncScope(event, sessionID) {
  const ev = normalizeEvent(event);
  if (!ev) return null;
  return { event: ev, sessionID: normalizeSessionID(sessionID || "main") };
}

function uniqueSolveSyncScopes(scopes = []) {
  const map = new Map();
  for (const scope of scopes) {
    const normalized = scope ? solveSyncScope(scope.event ?? scope.Event, scope.sessionID ?? scope.SessionID) : null;
    if (normalized) map.set(`${normalized.event}|${normalized.sessionID}`, normalized);
  }
  return Array.from(map.values());
}

function publishSolveSync(req, userID, { op, scopes = [], items = [], solveRefs = [], sessionStats = null, allScopes = false } = {}) {
  // A user's own change (there is a request) while their import is running; see noteLiveSolveWrite.
  if (req) {
    try {
      noteLiveSolveWrite(userID, { scopes, items, allScopes });
    } catch (_) {}
  }
  try {
    const id = String(userID || "").trim();
    if (!id || !notificationClientsByUser.get(id)?.size) return;

    const safeItems = Array.isArray(items) ? items.filter(Boolean) : [];
    const itemScopes = safeItems.map((item) => ({ event: item.Event, sessionID: item.SessionID }));
    const tooManyItems = safeItems.length > SOLVE_SYNC_MAX_ITEMS;
    const refs = Array.isArray(solveRefs) ? solveRefs.filter(Boolean).map(String) : [];

    publishNotification(
      id,
      {
        type: "solves.changed",
        op: String(op || "update"),
        sourceClientID: String(req?.get?.("x-pts-client") || "").slice(0, 80) || null,
        allScopes: !!allScopes,
        scopes: uniqueSolveSyncScopes([...scopes, ...itemScopes]),
        // Too many to send: the receiver refetches the scopes instead.
        items: tooManyItems ? [] : safeItems,
        itemsOmitted: tooManyItems,
        solveRefs: refs.length > SOLVE_SYNC_MAX_REFS ? [] : refs,
        sessionStats: sessionStats || null,
      },
      "sync"
    );
  } catch (err) {
    console.warn("publishSolveSync failed:", err?.message || err);
  }
}

function publishSessionsSync(req, userID, detail = {}) {
  try {
    const id = String(userID || "").trim();
    if (!id || !notificationClientsByUser.get(id)?.size) return;
    publishNotification(
      id,
      {
        type: "sessions.changed",
        sourceClientID: String(req?.get?.("x-pts-client") || "").slice(0, 80) || null,
        ...detail,
      },
      "sync"
    );
  } catch (err) {
    console.warn("publishSessionsSync failed:", err?.message || err);
  }
}

function publishNotificationToUsers(userIDs, payload, eventName = "social") {
  const uniqueUserIDs = Array.from(
    new Set((Array.isArray(userIDs) ? userIDs : []).map((id) => String(id || "").trim()).filter(Boolean))
  );

  uniqueUserIDs.forEach((userID) => publishNotification(userID, payload, eventName));
}

function compactDbMeta(meta = {}) {
  if (!meta || typeof meta !== "object") return {};

  const out = {};
  for (const [key, value] of Object.entries(meta)) {
    if (
      value == null ||
      value === "" ||
      (Array.isArray(value) && value.length === 0) ||
      (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)
    ) {
      continue;
    }

    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
      continue;
    }

    if (Array.isArray(value)) {
      out[key] = value.slice(0, 10);
      continue;
    }

    out[key] = "[object]";
  }

  return out;
}

function createDbMetricsContext(label, meta = {}) {
  return {
    label: String(label || "db").trim() || "db",
    meta: compactDbMeta(meta),
    startedAt: Date.now(),
    operations: [],
    counts: {},
    capacity: {
      total: 0,
      read: 0,
      write: 0,
      tables: {},
      indexes: {},
    },
    totalDurationMs: 0,
  };
}

function roundDbMetric(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1000) / 1000;
}

function roundUsdMetric(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1000000) / 1000000;
}

function addCapacityBucket(target, key, delta = {}) {
  if (!key) return;
  const existing = target[key] || { total: 0, read: 0, write: 0 };
  existing.total += Number(delta.total || 0);
  existing.read += Number(delta.read || 0);
  existing.write += Number(delta.write || 0);
  target[key] = existing;
}

function summarizeConsumedCapacityEntry(entry) {
  if (!entry || typeof entry !== "object") {
    return { total: 0, read: 0, write: 0, tables: {}, indexes: {} };
  }

  const read =
    Number.isFinite(Number(entry.ReadCapacityUnits)) ? Number(entry.ReadCapacityUnits) : 0;
  const write =
    Number.isFinite(Number(entry.WriteCapacityUnits)) ? Number(entry.WriteCapacityUnits) : 0;
  const totalExplicit =
    Number.isFinite(Number(entry.CapacityUnits)) ? Number(entry.CapacityUnits) : null;
  const total = totalExplicit != null ? totalExplicit : read + write;
  const summary = {
    total,
    read,
    write,
    tables: {},
    indexes: {},
  };

  const tableName = String(entry.TableName || "").trim();
  if (tableName) {
    addCapacityBucket(summary.tables, tableName, { total, read, write });
  }

  for (const [indexName, indexMetrics] of Object.entries(entry.GlobalSecondaryIndexes || {})) {
    const indexRead = Number(indexMetrics?.ReadCapacityUnits || 0);
    const indexWrite = Number(indexMetrics?.WriteCapacityUnits || 0);
    const indexTotal =
      Number.isFinite(Number(indexMetrics?.CapacityUnits))
        ? Number(indexMetrics.CapacityUnits)
        : indexRead + indexWrite;
    addCapacityBucket(summary.indexes, `GSI:${indexName}`, {
      total: indexTotal,
      read: indexRead,
      write: indexWrite,
    });
  }

  for (const [indexName, indexMetrics] of Object.entries(entry.LocalSecondaryIndexes || {})) {
    const indexRead = Number(indexMetrics?.ReadCapacityUnits || 0);
    const indexWrite = Number(indexMetrics?.WriteCapacityUnits || 0);
    const indexTotal =
      Number.isFinite(Number(indexMetrics?.CapacityUnits))
        ? Number(indexMetrics.CapacityUnits)
        : indexRead + indexWrite;
    addCapacityBucket(summary.indexes, `LSI:${indexName}`, {
      total: indexTotal,
      read: indexRead,
      write: indexWrite,
    });
  }

  return summary;
}

function mergeConsumedCapacitySummary(target, delta) {
  if (!target || !delta) return;

  target.total += Number(delta.total || 0);
  target.read += Number(delta.read || 0);
  target.write += Number(delta.write || 0);

  for (const [tableName, values] of Object.entries(delta.tables || {})) {
    addCapacityBucket(target.tables, tableName, values);
  }

  for (const [indexName, values] of Object.entries(delta.indexes || {})) {
    addCapacityBucket(target.indexes, indexName, values);
  }
}

function summarizeConsumedCapacity(consumedCapacity) {
  const entries = Array.isArray(consumedCapacity)
    ? consumedCapacity
    : consumedCapacity
      ? [consumedCapacity]
      : [];
  const summary = { total: 0, read: 0, write: 0, tables: {}, indexes: {} };

  for (const entry of entries) {
    mergeConsumedCapacitySummary(summary, summarizeConsumedCapacityEntry(entry));
  }

  return summary;
}

function inferCapacitySplit(commandName, capacitySummary) {
  const total = Number(capacitySummary?.total || 0);
  if (!Number.isFinite(total) || total <= 0) {
    return capacitySummary || { total: 0, read: 0, write: 0, tables: {}, indexes: {} };
  }

  const read = Number(capacitySummary?.read || 0);
  const write = Number(capacitySummary?.write || 0);
  if (read > 0 || write > 0) return capacitySummary;

  const summary = {
    ...(capacitySummary || {}),
    read: 0,
    write: 0,
  };

  if (["Get", "BatchGet", "Query", "Scan"].includes(commandName)) {
    summary.read = total;
    return summary;
  }

  if (["Put", "Update", "Delete", "BatchWrite"].includes(commandName)) {
    summary.write = total;
    return summary;
  }

  return summary;
}

function formatCapacityBreakdown(map = {}, limit = 6) {
  const entries = Object.entries(map)
    .map(([name, values]) => ({
      name,
      total: roundDbMetric(values?.total),
      read: roundDbMetric(values?.read),
      write: roundDbMetric(values?.write),
    }))
    .filter((entry) => entry.total || entry.read || entry.write)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, limit);

  return entries.map((entry) => `${entry.name}:${entry.total}/${entry.read}/${entry.write}`);
}

function recordDbOperation(entry) {
  if (!ENABLE_DB_LOGS) return;
  const store = dbMetricsStorage.getStore();
  if (!store) return;

  store.operations.push(entry);
  store.totalDurationMs += Number(entry?.durationMs || 0);
  store.counts[entry.command] = Number(store.counts[entry.command] || 0) + 1;
  if (entry?.capacity) {
    mergeConsumedCapacitySummary(store.capacity, entry.capacity);
  }
}

function formatDbMetricsSummary(store) {
  const counts = Object.entries(store?.counts || {})
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([command, count]) => `${command}=${count}`)
    .join(" ");
  const requestMs = Math.max(0, Date.now() - Number(store?.startedAt || Date.now()));
  const meta = compactDbMeta(store?.meta || {});
  const readUnits = roundDbMetric(store?.capacity?.read);
  const writeUnits = roundDbMetric(store?.capacity?.write);
  const totalUnits = roundDbMetric(store?.capacity?.total);
  const estimatedCostUsd =
    Number.isFinite(DB_READ_COST_PER_MILLION) && Number.isFinite(DB_WRITE_COST_PER_MILLION)
      ? roundUsdMetric(
          (readUnits / 1000000) * DB_READ_COST_PER_MILLION +
            (writeUnits / 1000000) * DB_WRITE_COST_PER_MILLION
        )
      : null;

  return {
    label: store?.label || "db",
    requestMs,
    dbMs: Math.round(Number(store?.totalDurationMs || 0)),
    opCount: Array.isArray(store?.operations) ? store.operations.length : 0,
    counts,
    capacityTotal: totalUnits,
    capacityRead: readUnits,
    capacityWrite: writeUnits,
    capacityTables: formatCapacityBreakdown(store?.capacity?.tables),
    capacityIndexes: formatCapacityBreakdown(store?.capacity?.indexes),
    ...(estimatedCostUsd != null ? { estimatedCostUsd } : {}),
    ...meta,
  };
}

function logDbMetricsSummary(store, extras = {}) {
  if (!ENABLE_DB_LOGS || !store) return;
  console.log("[db-summary]", {
    ...formatDbMetricsSummary(store),
    ...compactDbMeta(extras),
  });
}

async function withDbPhase(label, fn) {
  if (!ENABLE_DB_LOGS) return fn();

  const parent = dbMetricsStorage.getStore();
  if (!parent) return fn();

  const phaseStore = createDbMetricsContext(label, parent?.meta || {});
  return dbMetricsStorage.run(phaseStore, async () => {
    try {
      const result = await fn();
      logDbMetricsSummary(phaseStore, { phase: true });

      parent.operations.push(...(phaseStore.operations || []));
      parent.totalDurationMs += Number(phaseStore.totalDurationMs || 0);
      mergeConsumedCapacitySummary(parent.capacity, phaseStore.capacity);
      for (const [command, count] of Object.entries(phaseStore.counts || {})) {
        parent.counts[command] = Number(parent.counts[command] || 0) + Number(count || 0);
      }

      return result;
    } catch (error) {
      logDbMetricsSummary(phaseStore, {
        phase: true,
        failed: true,
        error: error?.message || "unknown",
      });

      parent.operations.push(...(phaseStore.operations || []));
      parent.totalDurationMs += Number(phaseStore.totalDurationMs || 0);
      mergeConsumedCapacitySummary(parent.capacity, phaseStore.capacity);
      for (const [command, count] of Object.entries(phaseStore.counts || {})) {
        parent.counts[command] = Number(parent.counts[command] || 0) + Number(count || 0);
      }

      throw error;
    }
  });
}

async function runWithDbMetrics(label, meta, fn) {
  if (!ENABLE_DB_LOGS) return fn();

  const context = createDbMetricsContext(label, meta);
  return dbMetricsStorage.run(context, async () => {
    try {
      const result = await fn();
      logDbMetricsSummary(context);
      return result;
    } catch (error) {
      logDbMetricsSummary(context, { failed: true, error: error?.message || "unknown" });
      throw error;
    }
  });
}

const originalDdbSend = ddb.send.bind(ddb);
ddb.send = async function instrumentedSend(command, ...args) {
  const startedAt = Date.now();
  const commandName =
    String(command?.constructor?.name || "UnknownCommand").replace(/Command$/, "") || "Unknown";
  // Drop cached profiles this write touches, before and after it lands, so a
  // read that starts mid-write can't cache the old value.
  const touchedProfileIDs = profileIDsFromWrite(commandName, command?.input);
  touchedProfileIDs.forEach((id) => profileCache.invalidate(id));
  if (touchedProfileIDs.length) {
    const invalidateAfter = () =>
      touchedProfileIDs.forEach((id) => {
        profileCache.invalidate(id);
        peopleDirectory.markDirty(id);
      });
    try {
      return await instrumentedSendInner(command, commandName, startedAt, args);
    } finally {
      invalidateAfter();
    }
  }
  return instrumentedSendInner(command, commandName, startedAt, args);
};

async function instrumentedSendInner(command, commandName, startedAt, args) {
  if (command?.input && command.input.ReturnConsumedCapacity == null) {
    command.input.ReturnConsumedCapacity = "INDEXES";
  }

  try {
    const result = await originalDdbSend(command, ...args);
    const durationMs = Date.now() - startedAt;
    const capacity = inferCapacitySplit(
      commandName,
      summarizeConsumedCapacity(result?.ConsumedCapacity)
    );
    recordDbOperation({
      command: commandName,
      durationMs,
      ok: true,
      capacity,
    });
    if (ENABLE_DB_LOGS && ENABLE_VERBOSE_DB_LOGS) {
      console.log("[db-op]", {
        command: commandName,
        durationMs,
        ok: true,
        capacityTotal: roundDbMetric(capacity.total),
        capacityRead: roundDbMetric(capacity.read),
        capacityWrite: roundDbMetric(capacity.write),
      });
    }
    return result;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    recordDbOperation({
      command: commandName,
      durationMs,
      ok: false,
      error: error?.name || error?.message || "unknown",
    });
    if (ENABLE_DB_LOGS && ENABLE_VERBOSE_DB_LOGS) {
      console.log("[db-op]", {
        command: commandName,
        durationMs,
        ok: false,
        error: error?.name || error?.message || "unknown",
      });
    }
    throw error;
  }
}
const BEST_CANDIDATES_K = Math.max(
  10,
  Math.min(500, Number(process.env.PTS_BEST_CANDIDATES_K || 100))
);
const CORE_EVENT_IDS = new Set([
  "222",
  "333",
  "444",
  "555",
  "666",
  "777",
  "333OH",
  "333BLD",
  "444BLD",
  "555BLD",
  "MBLD",
  "CLOCK",
  "MEGAMINX",
  "PYRAMINX",
  "SKEWB",
  "SQ1",
  "FMC",
  "RELAY_2X2-4X4_222_333_444",
  "RELAY_2X2-7X7_222_333_444_555_666_777",
  "RELAY_MINIGUILDFORD_222_333_333OH_444_555_SKEWB_PYRAMINX_SQ1_CLOCK_MEGAMINX",
  "RELAY",
]);
const TAG_SCOPE_EVENT_ALIASES = Object.freeze({
  "333OH": "333",
  "333BLD": "333",
  "333FM": "333",
  "333FT": "333",
  "333MBLD": "333",
  "MBLD": "333",
  "444BLD": "444",
  "555BLD": "555",
});

if (ENABLE_DB_LOGS) {
  app.use((req, res, next) => {
    const label = `${req.method} ${req.path}`;
    const meta = {
      userID: String(req.params?.userID || req.body?.userID || req.query?.userID || "").trim(),
      event: normalizeEvent(req.query?.event || req.body?.event || req.body?.Event || ""),
      sessionID: normalizeSessionID(req.query?.sessionID || req.body?.sessionID || "main"),
      solveRef: String(req.params?.solveRef || req.body?.solveRef || "").trim(),
    };

    const context = createDbMetricsContext(label, meta);
    dbMetricsStorage.run(context, () => {
      res.on("finish", () => {
        logDbMetricsSummary(context, { status: res.statusCode });
      });
      next();
    });
  });
}

function requirePkSk(res) {
  if (!USE_PK_SK) {
    res.status(500).json({
      error: "Server configured for non PK/SK table. Set PTS_USE_PK_SK=true.",
    });
    return false;
  }
  return true;
}

function isCoreEvent(event) {
  return CORE_EVENT_IDS.has(normalizeEvent(event));
}

function getTagScopeEventCandidates(event) {
  const normalized = normalizeEvent(event);
  const shared = TAG_SCOPE_EVENT_ALIASES[normalized] || normalized;
  if (!normalized) return [shared].filter(Boolean);
  if (shared === normalized) return [normalized];
  return [shared, normalized];
}

function hasCurrentStrictWindowVersion(item) {
  return Number(item?.StrictWindowVersion || 0) === STRICT_WINDOW_VERSION;
}

function hasCachedWorstMetrics(item) {
  if (!item) return false;

  const hasSingle =
    Number(item?.SolveCountIncluded || 0) === 0 || item?.WorstSingleMs !== undefined;
  const hasMo3 = Number(item?.SolveCountTotal || 0) < 3 || item?.WorstMo3Ms !== undefined;
  const hasAo5 = Number(item?.SolveCountTotal || 0) < 5 || item?.WorstAo5Ms !== undefined;
  const hasAo12 = Number(item?.SolveCountTotal || 0) < 12 || item?.WorstAo12Ms !== undefined;

  return hasSingle && hasMo3 && hasAo5 && hasAo12;
}

const ALLOWED_TAG_KEYS = new Set([
  "CubeModel",
  "CrossColor",
  "Method",
  "Alg_OLL",
  "Alg_PLL",
  "Alg_CMLL",
  "Alg_CLL",
  "Parity_OLL",
  "Parity_PLL",
  "Parity_Edge",
  "Mishap",
  "TimerInput",
  "SolveSource",
  "Custom1",
  "Custom2",
  "Custom3",
  "Custom4",
  "Custom5",
]);

const OLL_CASE_OPTIONS = [
  "Skip",
  ...Array.from({ length: 57 }, (_, index) => `OLL #${index + 1}`),
];

const PLL_CASE_OPTIONS = [
  "Skip",
  "Aa Perm",
  "Ab Perm",
  "E Perm",
  "H Perm",
  "Ua Perm",
  "Ub Perm",
  "Z Perm",
  "F Perm",
  "Ga Perm",
  "Gb Perm",
  "Gc Perm",
  "Gd Perm",
  "Ja Perm",
  "Jb Perm",
  "Na Perm",
  "Nb Perm",
  "Ra Perm",
  "Rb Perm",
  "T Perm",
  "V Perm",
  "Y Perm",
];

function buildDefaultTagConfig(tagOptions = null) {
  return {
    Fixed: {
      CubeModel: {
        label: "Cube Model",
        options: Array.isArray(tagOptions?.CubeModels) ? tagOptions.CubeModels : [],
      },
      CrossColor: {
        label: "Start Color",
        options: Array.isArray(tagOptions?.CrossColors)
          ? tagOptions.CrossColors
          : ["White", "Yellow", "Red", "Orange", "Blue", "Green"],
      },
      Method: {
        label: "Method",
        options: ["CFOP", "Roux", "ZZ", "Petrus", "LBL", "Other"],
      },
      Parity_OLL: { label: "OLL Parity", options: ["Yes"] },
      Parity_PLL: { label: "PLL Parity", options: ["Yes"] },
      Parity_Edge: { label: "Edge Parity", options: ["Yes"] },
      Mishap: {
        label: "Mishap",
        options: ["Pop", "Corner Twist", "Lockup", "Misscramble", "Dropped Cube", "Timer Issue"],
      },
      Alg_OLL: {
        label: "OLL",
        options: OLL_CASE_OPTIONS,
      },
      Alg_PLL: {
        label: "PLL",
        options: PLL_CASE_OPTIONS,
      },
      Alg_CMLL: {
        label: "CMLL",
        options: ["Skip"],
      },
      Alg_CLL: {
        label: "CLL",
        options: ["Skip"],
      },
      TimerInput: {
        label: "Timer Input",
        options: ["Keyboard", "Type", "Stackmat Timer", "GAN Bluetooth", "QiYi Timer", "GAN Cube"],
      },
      SolveSource: {
        label: "Solve Source",
        options: ["Standard", "Practice", "Shared", "Relay", "Import", "SmartCube", "WCA", "Custom Load"],
      },
    },
    CustomSlots: [
      { slot: "Custom1", label: "", options: [] },
      { slot: "Custom2", label: "", options: [] },
      { slot: "Custom3", label: "", options: [] },
      { slot: "Custom4", label: "", options: [] },
      { slot: "Custom5", label: "", options: [] },
    ],
  };
}

const WCA_EVENT_CODE_MAP = Object.freeze({
  "222": "222",
  "333": "333",
  "444": "444",
  "555": "555",
  "666": "666",
  "777": "777",
  "333oh": "333OH",
  "333bf": "333BLD",
  "444bf": "444BLD",
  "555bf": "555BLD",
  clock: "CLOCK",
  minx: "MEGAMINX",
  pyram: "PYRAMINX",
  skewb: "SKEWB",
  sq1: "SQ1",
  "333fm": "FMC",
  "333mbf": "MBLD",
});

const WCA_SUPPORTED_IMPORT_EVENTS = new Set([
  "222",
  "333",
  "444",
  "555",
  "666",
  "777",
  "333OH",
  "333BLD",
  "444BLD",
  "555BLD",
  "CLOCK",
  "MEGAMINX",
  "PYRAMINX",
  "SKEWB",
  "SQ1",
]);

function normalizeWcaId(value) {
  return String(value || "")
    .trim()
    .toUpperCase();
}

function titleizeSessionID(sessionID) {
  const sid = String(sessionID || "").trim();
  if (!sid || sid === "main") return "Main";
  return sid
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function createImportJobID() {
  return `impjob_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
}

function buildImportJobSK(jobID) {
  return `IMPORTJOB#${String(jobID || "").trim()}`;
}

function normalizeImportJobStatus(value) {
  const status = String(value || "").trim().toUpperCase();
  if (["PENDING", "QUEUED", "RUNNING", "FINALIZING", "COMPLETED", "FAILED", "CANCELED"].includes(status)) {
    return status;
  }
  return "PENDING";
}

function normalizeImportSourceKey(value) {
  return String(value || "")
    .trim()
    .slice(0, 240);
}

function normalizeImportSolveCount(value) {
  const count = Number(value || 0);
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.floor(count);
}

function coerceBoolean(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return null;
  if (["true", "1", "yes", "y", "paid", "active", "trialing", "pro", "premium"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "n", "free", "inactive", "canceled", "cancelled"].includes(normalized)) {
    return false;
  }
  return null;
}

function normalizeImportSolveTier(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return "";
  if (["free", "none", "basic"].includes(normalized)) return "free";
  if (["paid", "pro", "plus", "premium", "unlimited", "starter_paid"].includes(normalized)) {
    return "paid";
  }
  return "";
}

function resolveExplicitImportSolveLimit(profile = null, settings = {}) {
  const candidates = [
    profile?.ImportSolveLimit,
    profile?.importSolveLimit,
    settings?.importSolveLimit,
    settings?.ImportSolveLimit,
  ];

  for (const candidate of candidates) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }

  return null;
}

function getImportSolveAllowance(profile = null) {
  const settings =
    profile?.Settings && typeof profile.Settings === "object" ? profile.Settings : {};
  const explicitLimit = resolveExplicitImportSolveLimit(profile, settings);
  const used = normalizeImportSolveCount(profile?.ImportSolveCount ?? profile?.importSolveCount);

  if (explicitLimit != null) {
    return {
      isPaid: explicitLimit > FREE_IMPORT_SOLVE_LIMIT,
      limit: explicitLimit,
      used,
    };
  }

  const tierCandidates = [
    profile?.ImportSolveTier,
    profile?.importSolveTier,
    settings?.importSolveTier,
    settings?.ImportSolveTier,
  ];

  for (const candidate of tierCandidates) {
    const normalizedTier = normalizeImportSolveTier(candidate);
    if (!normalizedTier) continue;
    return {
      isPaid: normalizedTier === "paid",
      limit: normalizedTier === "paid" ? PAID_IMPORT_SOLVE_LIMIT : FREE_IMPORT_SOLVE_LIMIT,
      used,
    };
  }

  const booleanCandidates = [
    profile?.IsPaid,
    profile?.isPaid,
    settings?.isPaid,
  ];

  for (const candidate of booleanCandidates) {
    const coerced = coerceBoolean(candidate);
    if (coerced != null) {
      return {
        isPaid: coerced,
        limit: coerced ? PAID_IMPORT_SOLVE_LIMIT : FREE_IMPORT_SOLVE_LIMIT,
        used,
      };
    }
  }

  return {
    isPaid: false,
    limit: FREE_IMPORT_SOLVE_LIMIT,
    used,
  };
}

function buildImportSolveLimitError({ requested = 0, used = 0, limit = FREE_IMPORT_SOLVE_LIMIT, isPaid = false } = {}) {
  const remaining = Math.max(0, limit - used);
  const tierLabel = isPaid ? "paid" : "free";
  const error = new Error(
    `Import solve limit exceeded for ${tierLabel} users. Requested ${requested.toLocaleString()} solves, ${used.toLocaleString()} already imported, ${remaining.toLocaleString()} remaining out of ${limit.toLocaleString()}.`
  );
  error.code = "IMPORT_SOLVE_LIMIT_EXCEEDED";
  error.statusCode = 403;
  error.meta = {
    requested,
    used,
    remaining,
    limit,
    tier: tierLabel,
  };
  return error;
}

async function reserveImportSolveAllowance(userID, requestedCount, profile = null) {
  const requested = normalizeImportSolveCount(requestedCount);
  const currentProfile = profile || (await getUserProfile(userID));
  if (!currentProfile) throw new Error("User not found");

  const allowance = getImportSolveAllowance(currentProfile);
  if (requested <= 0) return allowance;
  if (allowance.used + requested > allowance.limit) {
    throw buildImportSolveLimitError({
      requested,
      used: allowance.used,
      limit: allowance.limit,
      isPaid: allowance.isPaid,
    });
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
        ConditionExpression:
          "attribute_exists(PK) AND (attribute_not_exists(#count) OR #count <= :maxBefore)",
        UpdateExpression: "SET #count = if_not_exists(#count, :zero) + :delta, #UpdatedAt = :updatedAt",
        ExpressionAttributeNames: {
          "#count": "ImportSolveCount",
          "#UpdatedAt": "UpdatedAt",
        },
        ExpressionAttributeValues: {
          ":zero": 0,
          ":delta": requested,
          ":maxBefore": allowance.limit - requested,
          ":updatedAt": nowIso(),
        },
      })
    );
  } catch (err) {
    if (String(err?.name || "") === "ConditionalCheckFailedException") {
      const refreshedProfile = await getUserProfile(userID);
      const refreshedAllowance = getImportSolveAllowance(refreshedProfile);
      throw buildImportSolveLimitError({
        requested,
        used: refreshedAllowance.used,
        limit: refreshedAllowance.limit,
        isPaid: refreshedAllowance.isPaid,
      });
    }
    throw err;
  }

  return {
    ...allowance,
    used: allowance.used + requested,
  };
}

async function releaseImportSolveAllowance(userID, releasedCount) {
  const released = normalizeImportSolveCount(releasedCount);
  if (!userID || released <= 0) return;

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
        ConditionExpression: "attribute_exists(PK) AND attribute_exists(#count) AND #count >= :released",
        UpdateExpression: "SET #count = #count - :released, #UpdatedAt = :updatedAt",
        ExpressionAttributeNames: {
          "#count": "ImportSolveCount",
          "#UpdatedAt": "UpdatedAt",
        },
        ExpressionAttributeValues: {
          ":released": released,
          ":updatedAt": nowIso(),
        },
      })
    );
  } catch (err) {
    console.error("releaseImportSolveAllowance failed:", err);
  }
}

function stableJsonValue(value) {
  if (Array.isArray(value)) return value.map((item) => stableJsonValue(item));
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort((a, b) => a.localeCompare(b))
      .reduce((acc, key) => {
        acc[key] = stableJsonValue(value[key]);
        return acc;
      }, {});
  }
  return value ?? null;
}

function stableJsonStringify(value) {
  return JSON.stringify(stableJsonValue(value));
}

function buildImportSessionScopeKey(event, sessionID) {
  const ev = normalizeEvent(event);
  const sid = normalizeSessionID(sessionID);
  if (!ev) return "";
  return `${ev}|${sid}`;
}

function parseImportSessionScopeKey(value) {
  const [event = "", sessionID = "main"] = String(value || "").split("|");
  const ev = normalizeEvent(event);
  const sid = normalizeSessionID(sessionID || "main");
  if (!ev) return null;
  return { event: ev, sessionID: sid };
}

// Identity of an imported solve: where it lives, when it was done, and what it was. The same
// solve imported again (same file, or a newer export containing it) maps to the same ID.
function buildDeterministicImportedSolveID({
  userID,
  event,
  sessionID,
  createdAt,
  rawTimeMs,
  scramble = "",
}) {
  const payload = stableJsonStringify({
    userID: String(userID || "").trim(),
    event: normalizeEvent(event),
    sessionID: normalizeSessionID(sessionID),
    createdAt: String(createdAt || "").trim(),
    rawTimeMs: Number(rawTimeMs),
    scramble: String(scramble ?? "").trim(),
  });

  return `imp_${crypto.createHash("sha256").update(payload).digest("hex").slice(0, 24)}`;
}

async function getImportJobItem(userID, jobID) {
  if (!userID || !jobID) return null;
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: {
        PK: `USER#${userID}`,
        SK: buildImportJobSK(jobID),
      },
    })
  );
  return out.Item || null;
}

async function listImportJobs(userID, limit = 20) {
  const out = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
      ExpressionAttributeValues: {
        ":pk": `USER#${userID}`,
        ":pfx": "IMPORTJOB#",
      },
      ScanIndexForward: false,
      Limit: Math.max(1, Math.min(100, Number(limit) || 20)),
    })
  );
  return Array.isArray(out?.Items) ? out.Items : [];
}

async function putImportJobItem(item) {
  if (!item?.PK || !item?.SK) throw new Error("Import job item missing PK/SK");
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

function publicImportJob(job) {
  if (!job) return null;
  return {
    jobID: String(job.JobID || ""),
    status: normalizeImportJobStatus(job.Status),
    format: String(job.Format || "").trim() || "unknown",
    sourceKey: String(job.SourceKey || "").trim() || "",
    totalSolves: Number(job.TotalSolves || 0),
    processedSolves: Number(job.ProcessedSolves || 0),
    // Background imports: how many staged solves the worker has been through (new or not).
    mode: String(job.Mode || "").toLowerCase() || "upload",
    stagedSolves: Number(job.StagedSolves || 0),
    scannedSolves: Number(job.ScannedSolves || 0),
    queuedAt: job.QueuedAt || null,
    totalChunks: Number(job.TotalChunks || 0),
    receivedChunks: Number(job.ReceivedChunks || 0),
    finalizedAt: job.FinalizedAt || null,
    createdAt: job.CreatedAt || null,
    updatedAt: job.UpdatedAt || null,
    startedAt: job.StartedAt || null,
    completedAt: job.CompletedAt || null,
    failedAt: job.FailedAt || null,
    error: job.Error || null,
    label: job.Label || "",
    metadata: job.Metadata && typeof job.Metadata === "object" ? job.Metadata : {},
    affectedEvents: Array.isArray(job.AffectedEvents) ? job.AffectedEvents : [],
    affectedSessionCount: Array.isArray(job.AffectedSessions) ? job.AffectedSessions.length : 0,
    recompute: job.Recompute && typeof job.Recompute === "object" ? job.Recompute : {},
  };
}

async function ensureSessionRecordExists(userID, event, sessionID, sessionName = null) {
  const ev = normalizeEvent(event);
  const sid = normalizeSessionID(sessionID);
  const key = { PK: `USER#${userID}`, SK: `SESSION#${ev}#${sid}` };

  const existing = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: key,
    })
  );

  if (existing.Item) return existing.Item;

  const ts = nowIso();
  const item = {
    ...key,
    ItemType: "SESSION",
    Event: ev,
    SessionID: sid,
    SessionName: String(sessionName || titleizeSessionID(sid) || "Main"),
    CreatedAt: ts,
    UpdatedAt: ts,
  };

  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  await ensureSessionStatsExists(userID, ev, sid);
  return item;
}

async function getAllSolvesForSession(userID, event, sessionID) {
  const ev = normalizeEvent(event);
  const sid = normalizeSessionID(sessionID);
  const items = [];
  let cursor = null;

  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: "GSI1",
        KeyConditionExpression: "GSI1PK = :pk",
        ExpressionAttributeValues: {
          ":pk": `SESSION#${userID}#${ev}#${sid}`,
        },
        ScanIndexForward: true,
        ExclusiveStartKey: cursor || undefined,
      })
    );

    if (Array.isArray(out.Items) && out.Items.length) items.push(...out.Items);
    cursor = out.LastEvaluatedKey || null;
  } while (cursor);

  return items;
}

async function getAllSolvesForEvent(userID, event) {
  const ev = normalizeEvent(event);
  const items = [];
  let cursor = null;

  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: "GSI2",
        KeyConditionExpression: "GSI2PK = :pk",
        ExpressionAttributeValues: {
          ":pk": `EVENT#${userID}#${ev}`,
        },
        ScanIndexForward: true,
        ExclusiveStartKey: cursor || undefined,
      })
    );

    if (Array.isArray(out.Items) && out.Items.length) items.push(...out.Items);
    cursor = out.LastEvaluatedKey || null;
  } while (cursor);

  return items;
}

async function listUserEvents(userID) {
  const [sessionOut, statsOut] = await Promise.all([
    ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "SESSION#",
        },
      })
    ),
    ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "EVENTSTATS#",
        },
      })
    ),
  ]);

  return Array.from(
    new Set(
      [...(sessionOut.Items || []), ...(statsOut.Items || [])]
        .map((item) => normalizeEvent(item?.Event))
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));
}

function hasCurrentDayBucketVersion(item) {
  return Number(item?.DayBucketVersion || 0) === DAY_BUCKET_VERSION;
}

async function getUserDayBucketTimeZone(userID) {
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userID}`, SK: "PROFILE" },
      ConsistentRead: true,
    })
  );

  const profile = out.Item || {};
  const settings = profile?.Settings && typeof profile.Settings === "object" ? profile.Settings : {};

  return getDayBucketTimeZone(
    settings?.timeZone ||
      settings?.TimeZone ||
      settings?.timezone ||
      settings?.Timezone ||
      profile?.timeZone ||
      profile?.TimeZone ||
      profile?.timezone ||
      profile?.Timezone
  );
}

function getTimeZoneParts(date, timeZone) {
  const resolvedTimeZone = getDayBucketTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: resolvedTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(byType.year || 0),
    month: Number(byType.month || 0),
    day: Number(byType.day || 0),
    hour: Number(byType.hour || 0),
    minute: Number(byType.minute || 0),
    second: Number(byType.second || 0),
  };
}

function getUtcMsForTimeZoneLocalParts(timeZone, year, month, day, hour = 0, minute = 0, second = 0) {
  let guess = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const target = Date.UTC(year, month - 1, day, hour, minute, second, 0);

  for (let i = 0; i < 4; i += 1) {
    const actual = getTimeZoneParts(new Date(guess), timeZone);
    const actualUtc = Date.UTC(
      actual.year,
      Math.max(0, actual.month - 1),
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0
    );
    const diff = target - actualUtc;
    if (diff === 0) break;
    guess += diff;
  }

  return guess;
}

function shiftIsoDay(dayKey, offsetDays) {
  const match = String(dayKey || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";

  const next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Number(offsetDays || 0), 12, 0, 0, 0));
  const year = next.getUTCFullYear();
  const month = String(next.getUTCMonth() + 1).padStart(2, "0");
  const day = String(next.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildDayBucketDirtySK({ dayKey, event = "", mainOnly = false } = {}) {
  const day = String(dayKey || "").trim();
  const ev = normalizeEvent(event);
  if (!day) return "";

  if (ev) {
    return mainOnly
      ? `DAYBUCKETDIRTY#EVENT#${ev}#MAIN#${day}`
      : `DAYBUCKETDIRTY#EVENT#${ev}#${day}`;
  }

  return `DAYBUCKETDIRTY#ALL#${day}`;
}

function collectDayKeysInRange(startDay = "", endDay = "") {
  const start = String(startDay || "").trim();
  const end = String(endDay || "").trim();
  if (!start || !end) return [];
  if (start > end) return [];

  const days = [];
  let current = start;
  let guard = 0;
  while (current && current <= end && guard < 5000) {
    days.push(current);
    current = shiftIsoDay(current, 1);
    guard += 1;
  }
  return days;
}

function getCreatedAtRangeForLocalDays({ startDay = "", endDay = "", timeZone = "" } = {}) {
  const resolvedTimeZone = getDayBucketTimeZone(timeZone);
  const startKey = String(startDay || "").trim();
  const endKey = String(endDay || "").trim();
  const startMatch = startKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const endMatch = endKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  const startIso = startMatch
    ? new Date(
        getUtcMsForTimeZoneLocalParts(
          resolvedTimeZone,
          Number(startMatch[1]),
          Number(startMatch[2]),
          Number(startMatch[3]),
          0,
          0,
          0
        )
      ).toISOString()
    : "";

  const exclusiveEndKey = endMatch ? shiftIsoDay(endKey, 1) : "";
  const exclusiveEndMatch = exclusiveEndKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const endExclusiveIso = exclusiveEndMatch
    ? new Date(
        getUtcMsForTimeZoneLocalParts(
          resolvedTimeZone,
          Number(exclusiveEndMatch[1]),
          Number(exclusiveEndMatch[2]),
          Number(exclusiveEndMatch[3]),
          0,
          0,
          0
        )
      ).toISOString()
    : "";

  return {
    timeZone: resolvedTimeZone,
    startIso,
    endExclusiveIso,
  };
}

function filterSolvesToDay(solves, dayKey, timeZone) {
  const day = String(dayKey || "").trim();
  return (Array.isArray(solves) ? solves : []).filter(
    (solve) => getDayKey(solve?.CreatedAt, { timeZone }) === day
  );
}

async function getEventSolvesForLocalDay(userID, event, dayKey, timeZone) {
  const ev = normalizeEvent(event);
  const day = String(dayKey || "").trim();
  if (!userID || !ev || !day) return [];

  const { startIso, endExclusiveIso } = getCreatedAtRangeForLocalDays({
    startDay: day,
    endDay: day,
    timeZone,
  });

  if (!startIso || !endExclusiveIso) return [];

  let cursor = undefined;
  const all = [];

  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: "GSI2",
        KeyConditionExpression: "GSI2PK = :pk AND GSI2SK BETWEEN :startSk AND :endSk",
        ExpressionAttributeValues: {
          ":pk": `EVENT#${userID}#${ev}`,
          ":startSk": startIso,
          ":endSk": endExclusiveIso,
        },
        ScanIndexForward: true,
        ExclusiveStartKey: cursor,
        Limit: 1000,
      })
    );

    if (Array.isArray(out.Items) && out.Items.length) all.push(...out.Items);
    cursor = out.LastEvaluatedKey || null;
  } while (cursor);

  return all;
}

async function writeDayBucketItem(item) {
  if (!item) return null;
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

async function deleteDayBucketItem(userID, dayKey, event = "", mainOnly = false) {
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: {
        PK: `USER#${userID}`,
        SK: buildDayBucketSK({ dayKey, event, mainOnly }),
      },
    })
  );
  return null;
}

async function recomputeEventDayBucket(userID, event, dayKey, { mainOnly = false } = {}) {
  const ev = normalizeEvent(event);
  const day = String(dayKey || "").trim();
  if (!ev || !day) return null;

  const timeZone = await getUserDayBucketTimeZone(userID);
  const solves = await getEventSolvesForLocalDay(userID, ev, day, timeZone);
  const filtered = solves.filter((solve) =>
    mainOnly ? normalizeSessionID(solve?.SessionID) === "main" : true
  );

  if (!filtered.length) {
    return deleteDayBucketItem(userID, day, ev, mainOnly);
  }

  return writeDayBucketItem(
    buildDayBucketItem({
      userID,
      dayKey: day,
      event: ev,
      mainOnly,
      timeZone,
      solves: filtered,
    })
  );
}

// Runs fn over items with at most `limit` in flight, keeping result order.
async function mapWithConcurrency(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, list.length)) }, async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      results[index] = await fn(list[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

const DAY_BUCKET_RECOMPUTE_CONCURRENCY = 8;
// Parallel batch calls per import chunk. One user's items share a partition key, and on real
// DynamoDB that key tops out near 1,000 writes/s (~240 imported solves/s, measured on PTSDev
// 2026-11-14), so more than a few only buys throttling.
const IMPORT_DDB_CONCURRENCY = Math.max(1, Number(process.env.PTS_IMPORT_DDB_CONCURRENCY || 3));

async function recomputeAllEventsDayBucket(userID, dayKey, { timeZone: knownTimeZone, events: knownEvents } = {}) {
  const day = String(dayKey || "").trim();
  if (!day) return null;

  const timeZone = knownTimeZone || (await getUserDayBucketTimeZone(userID));
  const events = Array.isArray(knownEvents) ? knownEvents : await listUserEvents(userID);
  if (!events.length) {
    return deleteDayBucketItem(userID, day);
  }

  const eventItems = await batchGetItems(
    events.map((event) => ({
      PK: `USER#${userID}`,
      SK: buildDayBucketSK({ dayKey: day, event }),
    }))
  );
  const summaries = (eventItems || []).filter((item) => Number(item?.SolveCountTotal || 0) > 0);

  if (!summaries.length) {
    return deleteDayBucketItem(userID, day);
  }

  return writeDayBucketItem(
    buildDayBucketItem({
      userID,
      dayKey: day,
      timeZone,
      sourceBuckets: summaries,
    })
  );
}

function collectDayBucketScopesForSolveMutation({ oldSolve = null, newSolve = null, timeZone = "" } = {}) {
  const scopes = new Map();
  const addScope = (solve) => {
    if (!solve) return;
    const event = normalizeEvent(solve?.Event);
    const dayKey = getDayKey(solve?.CreatedAt, { timeZone });
    if (!event || !dayKey) return;
    scopes.set(`${event}|${dayKey}`, { event, dayKey });
  };

  addScope(oldSolve);
  addScope(newSolve);
  return scopes;
}

function buildDirtyDayBucketScopesFromSolveMutation({ oldSolve = null, newSolve = null, timeZone = "" } = {}) {
  const dirtyScopes = new Map();
  const baseScopes = collectDayBucketScopesForSolveMutation({ oldSolve, newSolve, timeZone });
  for (const scope of baseScopes.values()) {
    dirtyScopes.set(`EVENT|${scope.event}|${scope.dayKey}`, {
      event: scope.event,
      dayKey: scope.dayKey,
      mainOnly: false,
      allEvents: false,
    });
    dirtyScopes.set(`MAIN|${scope.event}|${scope.dayKey}`, {
      event: scope.event,
      dayKey: scope.dayKey,
      mainOnly: true,
      allEvents: false,
    });
    dirtyScopes.set(`ALL|${scope.dayKey}`, {
      event: "",
      dayKey: scope.dayKey,
      mainOnly: false,
      allEvents: true,
    });
  }
  return dirtyScopes;
}

async function markDayBucketScopesDirty(userID, scopes = new Map()) {
  if (!userID || !scopes?.size) return [];

  return Promise.all(
    Array.from(scopes.values()).map((scope) => {
      const sk = buildDayBucketDirtySK({
        dayKey: scope.dayKey,
        event: scope.allEvents ? "" : scope.event,
        mainOnly: scope.mainOnly,
      });
      if (!sk) return null;
      return ddb.send(
        new PutCommand({
          TableName: TABLE,
          Item: {
            PK: `USER#${userID}`,
            SK: sk,
            ItemType: "DAYBUCKETDIRTY",
            DayKey: scope.dayKey,
            ...(scope.allEvents ? {} : { Event: scope.event }),
            ...(scope.mainOnly ? { MainOnly: true } : {}),
            UpdatedAt: nowIso(),
          },
        })
      );
    })
  );
}

async function clearDayBucketDirtyScopes(userID, scopes = []) {
  const requests = (Array.isArray(scopes) ? scopes : [])
    .map((scope) => ({
      DeleteRequest: {
        Key: {
          PK: `USER#${userID}`,
          SK: buildDayBucketDirtySK({
            dayKey: scope.dayKey,
            event: scope.allEvents ? "" : scope.event,
            mainOnly: scope.mainOnly,
          }),
        },
      },
    }))
    .filter((request) => Boolean(request?.DeleteRequest?.Key?.SK));

  if (!requests.length) return 0;
  return batchWriteRequestsWithRetry(requests);
}

async function recomputeDirtyDayBucketScopes(userID, scopes = [], knownTimeZone = "") {
  const requested = Array.isArray(scopes) ? scopes : [];
  if (!userID || !requested.length) return [];
  const timeZone = knownTimeZone || (await getUserDayBucketTimeZone(userID));

  const groupedEventScopes = new Map();
  const allDayKeys = new Set();

  for (const scope of requested) {
    if (scope?.allEvents) {
      if (scope.dayKey) allDayKeys.add(scope.dayKey);
      continue;
    }
    const event = normalizeEvent(scope?.event);
    const dayKey = String(scope?.dayKey || "").trim();
    if (!event || !dayKey) continue;
    groupedEventScopes.set(`${event}|${dayKey}`, { event, dayKey });
    allDayKeys.add(dayKey);
  }

  // Event buckets first; each all-events bucket is merged from them, once per day.
  if (groupedEventScopes.size) {
    await recomputeDayBucketsForScopes({
      userID,
      scopes: groupedEventScopes,
      timeZone,
      includeAllEvents: false,
    });
  }

  if (allDayKeys.size) {
    const events = await listUserEvents(userID);
    await mapWithConcurrency(Array.from(allDayKeys), DAY_BUCKET_RECOMPUTE_CONCURRENCY, (dayKey) =>
      recomputeAllEventsDayBucket(userID, dayKey, { timeZone, events })
    );
  }

  await clearDayBucketDirtyScopes(userID, requested);
  return requested;
}

async function recomputeDayBucketsForScopes({
  userID,
  scopes = new Map(),
  timeZone = "",
  includeAllEvents = true,
}) {
  if (!userID || !scopes?.size) return [];

  const results = await mapWithConcurrency(Array.from(scopes.values()), DAY_BUCKET_RECOMPUTE_CONCURRENCY, async (scope) => {
    const daySolves = await getEventSolvesForLocalDay(userID, scope.event, scope.dayKey, timeZone);
    const mainDaySolves = daySolves.filter(
      (solve) => normalizeSessionID(solve?.SessionID) === "main"
    );

    const [eventBucket, mainBucket] = await Promise.all([
      daySolves.length
        ? writeDayBucketItem(
            buildDayBucketItem({
              userID,
              dayKey: scope.dayKey,
              event: scope.event,
              timeZone,
              solves: daySolves,
            })
          )
        : deleteDayBucketItem(userID, scope.dayKey, scope.event, false),
      mainDaySolves.length
        ? writeDayBucketItem(
            buildDayBucketItem({
              userID,
              dayKey: scope.dayKey,
              event: scope.event,
              mainOnly: true,
              timeZone,
              solves: mainDaySolves,
            })
          )
        : deleteDayBucketItem(userID, scope.dayKey, scope.event, true),
    ]);

    return {
      dayKey: scope.dayKey,
      event: scope.event,
      eventBucket,
      mainBucket,
      allEventsBucket: null,
    };
  });

  if (!includeAllEvents) return results;

  // Merged from the event buckets above, so only after they are all written,
  // and once per day however many events touched it.
  const events = await listUserEvents(userID);
  const dayKeys = Array.from(new Set(results.map((result) => result.dayKey)));
  const allEventsBuckets = await mapWithConcurrency(dayKeys, DAY_BUCKET_RECOMPUTE_CONCURRENCY, (dayKey) =>
    recomputeAllEventsDayBucket(userID, dayKey, { timeZone, events })
  );
  const allEventsByDay = new Map(dayKeys.map((dayKey, index) => [dayKey, allEventsBuckets[index]]));
  return results.map((result) => ({ ...result, allEventsBucket: allEventsByDay.get(result.dayKey) || null }));
}

async function recomputeDayBucketsForSolveMutation({ userID, oldSolve = null, newSolve = null }) {
  const timeZone = await getUserDayBucketTimeZone(userID);
  const scopes = collectDayBucketScopesForSolveMutation({ oldSolve, newSolve, timeZone });
  return recomputeDayBucketsForScopes({ userID, scopes, timeZone });
}

async function markDayBucketsDirtyForSolveMutation({ userID, oldSolve = null, newSolve = null }) {
  if (!userID) return [];
  const timeZone = await getUserDayBucketTimeZone(userID);
  const scopes = buildDirtyDayBucketScopesFromSolveMutation({
    oldSolve,
    newSolve,
    timeZone,
  });
  if (!scopes.size) return [];
  return markDayBucketScopesDirty(userID, scopes);
}

async function queryDayBucketItemsByPrefix(userID, prefix) {
  const items = [];
  let cursor = null;

  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": prefix,
        },
        ExclusiveStartKey: cursor || undefined,
      })
    );

    if (Array.isArray(out.Items) && out.Items.length) items.push(...out.Items);
    cursor = out.LastEvaluatedKey || null;
  } while (cursor);

  return items;
}

async function queryUserItemsByPrefix(userID, prefix) {
  const items = [];
  let cursor = null;

  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": prefix,
        },
        ExclusiveStartKey: cursor || undefined,
      })
    );

    if (Array.isArray(out.Items) && out.Items.length) items.push(...out.Items);
    cursor = out.LastEvaluatedKey || null;
  } while (cursor);

  return items;
}

async function queryUserItemsByRange(userID, start, end) {
  const items = [];
  let cursor = null;

  do {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND SK BETWEEN :start AND :end",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":start": start,
          ":end": end,
        },
        ScanIndexForward: true,
        ExclusiveStartKey: cursor || undefined,
      })
    );

    if (Array.isArray(out.Items) && out.Items.length) items.push(...out.Items);
    cursor = out.LastEvaluatedKey || null;
  } while (cursor);

  return items;
}

async function recomputeAllEventsDayBuckets(userID, dayKeys, { timeZone } = {}) {
  const days = Array.from(dayKeys || []).sort();
  if (!days.length) return;
  const zone = timeZone || (await getUserDayBucketTimeZone(userID));
  const events = await listUserEvents(userID);
  await mapWithConcurrency(days, DAY_BUCKET_RECOMPUTE_CONCURRENCY, (dayKey) =>
    recomputeAllEventsDayBucket(userID, dayKey, { timeZone: zone, events })
  );
}

// `allEvents: false` leaves the all-events buckets for the caller, which can rebuild them once
// for several events (an import touching eleven events would otherwise redo each day eleven times).
async function recomputeAllDayBucketsForEvent(userID, event, { allEvents = true } = {}) {
  const ev = normalizeEvent(event);
  if (!ev) return { event: null, daysAffected: [] };

  const timeZone = await getUserDayBucketTimeZone(userID);
  const [existingAll, existingMain] = await Promise.all([
    queryDayBucketItemsByPrefix(userID, `DAYBUCKET#EVENT#${ev}#`),
    queryDayBucketItemsByPrefix(userID, `DAYBUCKET#EVENT#${ev}#MAIN#`),
  ]);

  const allDaysAffected = new Set();
  const daysWithAll = new Set();
  const daysWithMain = new Set();
  const repeatedDays = new Set();

  // One day at a time: 500k solves held at once is more than the API process has to give.
  const days = iterateSolvesByDay(
    iterateQueryItems(ddb, TABLE, {
      indexName: "GSI2",
      keyConditionExpression: "GSI2PK = :pk",
      expressionAttributeValues: { ":pk": `EVENT#${userID}#${ev}` },
    }),
    (solve) => getDayKey(solve?.CreatedAt, { timeZone })
  );

  const inFlight = new Set();
  let writeError = null;
  for await (const { dayKey, solves: daySolves, repeat } of days) {
    allDaysAffected.add(dayKey);
    daysWithAll.add(dayKey);
    if (repeat) {
      repeatedDays.add(dayKey);
      continue;
    }
    const mainSolves = daySolves.filter((solve) => normalizeSessionID(solve?.SessionID) === "main");
    if (mainSolves.length) daysWithMain.add(dayKey);

    // Items are built now so the day's solves can be let go; the writes overlap with reading on,
    // a bounded number at a time (years of history is thousands of days).
    const items = [buildDayBucketItem({ userID, dayKey, event: ev, timeZone, solves: daySolves })];
    if (mainSolves.length) {
      items.push(buildDayBucketItem({ userID, dayKey, event: ev, mainOnly: true, timeZone, solves: mainSolves }));
    }
    for (const item of items) {
      const write = writeDayBucketItem(item)
        .catch((err) => { writeError ||= err; })
        .finally(() => inFlight.delete(write));
      inFlight.add(write);
    }
    while (inFlight.size >= DAY_BUCKET_RECOMPUTE_CONCURRENCY * 2) await Promise.race(inFlight);
    if (writeError) break;
  }
  await Promise.all(inFlight);
  if (writeError) throw writeError;

  const writes = [];

  for (const dayKey of repeatedDays) {
    daysWithMain.add(dayKey);
    writes.push(() => recomputeEventDayBucket(userID, ev, dayKey));
    writes.push(() => recomputeEventDayBucket(userID, ev, dayKey, { mainOnly: true }));
  }

  for (const item of existingAll) {
    if (String(item?.ScopeVariant || "") === "MAIN") continue;
    const dayKey = String(item?.BucketDay || "");
    if (!dayKey) continue;
    allDaysAffected.add(dayKey);
    if (!daysWithAll.has(dayKey)) writes.push(() => deleteDayBucketItem(userID, dayKey, ev));
  }

  for (const item of existingMain) {
    const dayKey = String(item?.BucketDay || "");
    if (!dayKey) continue;
    allDaysAffected.add(dayKey);
    if (!daysWithMain.has(dayKey)) writes.push(() => deleteDayBucketItem(userID, dayKey, ev, true));
  }

  await mapWithConcurrency(writes, DAY_BUCKET_RECOMPUTE_CONCURRENCY, (write) => write());

  if (allEvents) await recomputeAllEventsDayBuckets(userID, allDaysAffected, { timeZone });

  return {
    event: ev,
    daysAffected: Array.from(allDaysAffected).sort(),
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "PTS-Timer-WCA-Import",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`WCA request failed (${res.status})`);
    }

    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("WCA response was not valid JSON");
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchWcaResultsPayload(wcaID) {
  const urls = [
    `https://www.worldcubeassociation.org/api/v0/persons/${encodeURIComponent(wcaID)}/results`,
    `https://www.worldcubeassociation.org/api/v0/persons/${encodeURIComponent(wcaID)}/results.json`,
    `https://www.worldcubeassociation.org/api/v0/persons/${encodeURIComponent(wcaID)}`,
    `https://www.worldcubeassociation.org/persons/${encodeURIComponent(wcaID)}.json`,
  ];

  let lastError = null;
  for (const url of urls) {
    try {
      return await fetchJsonWithTimeout(url);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error("Unable to fetch WCA results");
}

async function fetchWcaCompetitionPayload(competitionID) {
  const encoded = encodeURIComponent(String(competitionID || "").trim());
  if (!encoded) return null;

  const urls = [
    `https://www.worldcubeassociation.org/api/v0/competitions/${encoded}`,
    `https://www.worldcubeassociation.org/api/v0/competitions/${encoded}.json`,
    `https://www.worldcubeassociation.org/competitions/${encoded}.json`,
  ];

  let lastError = null;
  for (const url of urls) {
    try {
      return await fetchJsonWithTimeout(url);
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError) {
    console.warn(`[wca/import] Failed to fetch competition ${competitionID}: ${lastError.message}`);
  }
  return null;
}

function getWcaEventCode(raw) {
  const key = String(raw || "")
    .trim()
    .toLowerCase();

  if (!key) return "";
  if (WCA_EVENT_CODE_MAP[key]) return WCA_EVENT_CODE_MAP[key];

  const upper = String(raw || "").trim().toUpperCase();
  return WCA_SUPPORTED_IMPORT_EVENTS.has(upper) ? upper : "";
}

function getWcaAttemptValues(entry) {
  if (!entry || typeof entry !== "object") return [];

  if (Array.isArray(entry.attempts)) return entry.attempts;
  if (Array.isArray(entry.solves)) return entry.solves;
  if (Array.isArray(entry.results)) return entry.results;

  const values = [];
  for (let i = 1; i <= 5; i++) {
    const key = `value${i}`;
    if (typeof entry[key] !== "undefined" && entry[key] !== null) {
      values.push(entry[key]);
    }
  }
  return values;
}

function parseWcaAttemptValue(input) {
  const rawValue =
    input && typeof input === "object"
      ? input.result ?? input.value ?? input.time ?? input.best ?? null
      : input;
  const n = Number(rawValue);

  if (!Number.isFinite(n) || n === 0) return null;
  if (n < 0) {
    return {
      rawTimeMs: 0,
      penalty: "DNF",
    };
  }

  return {
    rawTimeMs: Math.round(n * 10),
    penalty: null,
  };
}

function parseWcaDateCandidate(input) {
  if (input instanceof Date && Number.isFinite(input.getTime())) {
    return input;
  }

  if (typeof input === "number" && Number.isFinite(input)) {
    const ms = Math.abs(input) >= 1e11 ? Math.round(input) : Math.round(input * 1000);
    const parsed = new Date(ms);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }

  const value = String(input || "").trim();
  if (!value) return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return parseWcaDateCandidate(Number(value));

  const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const parsed = dateOnlyMatch
    ? new Date(
        Date.UTC(
          Number(dateOnlyMatch[1]),
          Number(dateOnlyMatch[2]) - 1,
          Number(dateOnlyMatch[3]),
          12,
          0,
          0,
          0
        )
      )
    : new Date(value);

  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function resolveImportedCreatedAt(input, fallbackMs = Date.now()) {
  const candidates = [
    input?.createdAt,
    input?.created_at,
    input?.CreatedAt,
    input?.datetime,
    input?.DateTime,
    input?.dateTime,
    input?.date,
    input?.Date,
    input?.timestamp,
    input?.timestamp_ms,
    input?.timestampMs,
    input?.ts,
  ];

  for (const candidate of candidates) {
    const parsed = parseWcaDateCandidate(candidate);
    if (parsed) return parsed.toISOString();
  }

  return new Date(fallbackMs).toISOString();
}

function getWcaRoundOrderValue(entry) {
  const rawRound =
    entry?.round_type_id ||
    entry?.roundTypeId ||
    entry?.round?.id ||
    entry?.round ||
    "";
  const round = String(rawRound || "").trim().toLowerCase();
  if (!round) return 0;

  if (round === "f") return 100;
  const match = round.match(/^r(\d+)$/);
  if (match) return Number(match[1]) || 0;
  return 0;
}

function getWcaCompetitionID(entry) {
  const directCompetition =
    entry?.competition?.id || entry?.competition_id || entry?.competitionId || entry?.competition;
  if (typeof directCompetition === "string" && directCompetition.trim()) {
    return directCompetition.trim();
  }

  const rootID = entry?.id;
  const looksLikeCompetitionPayload =
    typeof rootID === "string" &&
    rootID.trim() &&
    (entry?.class === "competition" ||
      entry?.start_date ||
      entry?.startDate ||
      entry?.end_date ||
      entry?.endDate ||
      Array.isArray(entry?.event_ids));

  if (looksLikeCompetitionPayload) {
    return rootID.trim();
  }

  return String(
    ""
  ).trim();
}

function buildWcaCompetitionDateMap(payload) {
  const queue = [payload];
  const seen = new Set();
  const out = new Map();

  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object") continue;
    if (seen.has(current)) continue;
    seen.add(current);

    if (Array.isArray(current)) {
      for (const item of current) queue.push(item);
      continue;
    }

    const competitionID = getWcaCompetitionID(current);
    const start = parseWcaDateCandidate(
      current?.start_date ||
        current?.startDate ||
        current?.competition?.start_date ||
        current?.competition?.startDate
    );
    const end = parseWcaDateCandidate(
      current?.end_date ||
        current?.endDate ||
        current?.competition?.end_date ||
        current?.competition?.endDate
    );
    const single =
      parseWcaDateCandidate(current?.date) ||
      parseWcaDateCandidate(current?.competition_date) ||
      parseWcaDateCandidate(current?.competitionDate) ||
      parseWcaDateCandidate(current?.competition?.date);

    // A result row's own `name` is the competitor, so only trust a name that
    // sits on the competition object itself.
    const isCompetitionObject =
      !!competitionID &&
      typeof current?.id === "string" &&
      current.id.trim() === competitionID &&
      !current?.competition_id &&
      !current?.competitionId;
    const nested = current?.competition && typeof current.competition === "object" ? current.competition : null;
    const name = String((isCompetitionObject ? current?.name : nested?.name) || "").trim();
    const city = String((isCompetitionObject ? current?.city : nested?.city) || "").trim();
    const country = String(
      (isCompetitionObject ? current?.country_iso2 || current?.country_iso : nested?.country_iso2) || ""
    ).trim();

    if (competitionID && (start || end || single || name)) {
      const prior = out.get(competitionID) || {};
      out.set(competitionID, {
        start: prior.start || start || single || null,
        end: prior.end || end || single || start || null,
        single: prior.single || single || start || end || null,
        name: prior.name || name || null,
        city: prior.city || city || null,
        country: prior.country || country || null,
      });
    }

    for (const value of Object.values(current)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }

  return out;
}

async function hydrateWcaCompetitionDateMap(payload) {
  const out = buildWcaCompetitionDateMap(payload);
  const queue = [payload];
  const seen = new Set();
  const missingCompetitionIDs = new Set();

  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object") continue;
    if (seen.has(current)) continue;
    seen.add(current);

    if (Array.isArray(current)) {
      for (const item of current) queue.push(item);
      continue;
    }

    const competitionID = getWcaCompetitionID(current);
    const known = competitionID ? out.get(competitionID) : null;
    if (competitionID && (!known || !known.name || !(known.start || known.single))) {
      missingCompetitionIDs.add(competitionID);
    }

    for (const value of Object.values(current)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }

  for (const competitionID of missingCompetitionIDs) {
    const payload = await fetchWcaCompetitionPayload(competitionID);
    if (!payload) continue;

    const fetched = buildWcaCompetitionDateMap(payload).get(competitionID);
    if (fetched) {
      const prior = out.get(competitionID) || {};
      out.set(competitionID, {
        start: prior.start || fetched.start || null,
        end: prior.end || fetched.end || null,
        single: prior.single || fetched.single || null,
        name: prior.name || fetched.name || null,
        city: prior.city || fetched.city || null,
        country: prior.country || fetched.country || null,
      });
    }
  }

  return out;
}

function getWcaResultDate(entry, competitionDateMap = null) {
  const candidates = [
    entry?.date,
    entry?.start_date,
    entry?.startDate,
    entry?.end_date,
    entry?.endDate,
    entry?.competition_date,
    entry?.competitionDate,
    entry?.round_date,
    entry?.roundDate,
    entry?.competition?.start_date,
    entry?.competition?.startDate,
    entry?.competition?.end_date,
    entry?.competition?.endDate,
    entry?.competition?.date,
    entry?.competition?.schedule?.start_date,
    entry?.competition?.schedule?.startDate,
    entry?.competition?.schedule?.end_date,
    entry?.competition?.schedule?.endDate,
    ...(Array.isArray(entry?.competition?.dates) ? entry.competition.dates : []),
  ];

  for (const candidate of candidates) {
    const parsed = parseWcaDateCandidate(candidate);
    if (parsed) return parsed;
  }

  let start = parseWcaDateCandidate(entry?.competition?.start_date || entry?.competition?.startDate);
  let end = parseWcaDateCandidate(entry?.competition?.end_date || entry?.competition?.endDate);
  if ((!start || !end) && competitionDateMap instanceof Map) {
    const competitionDates = competitionDateMap.get(getWcaCompetitionID(entry));
    if (competitionDates) {
      start = start || competitionDates.start || competitionDates.single || null;
      end = end || competitionDates.end || competitionDates.single || null;
    }
  }
  if (start && end) {
    const startUtc = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
    const endUtc = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
    const spanDays = Math.max(0, Math.round((endUtc - startUtc) / 86400000));
    const roundOrder = getWcaRoundOrderValue(entry);
    const derivedDayOffset = Math.min(spanDays, Math.max(0, roundOrder - 1));
    return new Date(startUtc + derivedDayOffset * 86400000 + 12 * 3600000);
  }

  return null;
}

function getWcaRoundTypeID(entry) {
  const round = entry?.round_type_id || entry?.roundTypeId || entry?.round?.id || entry?.round || "";
  return typeof round === "string" || typeof round === "number" ? String(round).trim() : "";
}

function getWcaCompetitionLabel(entry) {
  const competition = getWcaCompetitionID(entry);
  const round = getWcaRoundTypeID(entry);
  return [competition, round].filter(Boolean).join(" · ");
}

function parseWcaImportNote(note) {
  const match = String(note || "").match(/^WCA import · ([^·]+?)(?: · ([^·]+))?$/);
  if (!match) return null;
  return { Competition: match[1].trim(), CompetitionRound: match[2] ? match[2].trim() : null };
}

function toUtcDayKey(date) {
  return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

// One WCACOMP# item per competition the user has imported: the display name
// and dates the competition page and calendar need, plus each round's official
// result (placement and average aren't derivable from the solves alone).
function buildWcaCompetitionItems(userID, rows, competitionInfoMap) {
  const byCompetition = new Map();

  for (const row of Array.isArray(rows) ? rows : []) {
    const competitionID = String(row?.competitionID || "").trim();
    const event = String(row?.eventCode || "").trim();
    if (!competitionID || !WCA_SUPPORTED_IMPORT_EVENTS.has(event)) continue;

    const info = competitionInfoMap instanceof Map ? competitionInfoMap.get(competitionID) || {} : {};
    let comp = byCompetition.get(competitionID);
    if (!comp) {
      const startDay = toUtcDayKey(info.start || info.single) || toUtcDayKey(row.happenedAt);
      comp = {
        PK: `USER#${userID}`,
        SK: `WCACOMP#${competitionID}`,
        ItemType: "WCACOMPETITION",
        CompetitionID: competitionID,
        Name: info.name || competitionID,
        City: info.city || null,
        Country: info.country || null,
        StartDay: startDay,
        EndDay: toUtcDayKey(info.end || info.single) || startDay,
        Rounds: [],
        SolveCount: 0,
      };
      byCompetition.set(competitionID, comp);
    }

    const attempts = (Array.isArray(row.attemptValues) ? row.attemptValues : []).filter(
      (value) => parseWcaAttemptValue(value) !== null
    );
    comp.Rounds.push({
      Event: event,
      RoundTypeID: row.roundTypeID || "",
      Pos: row.pos,
      // WCA stores centiseconds; -1 is DNF, -2 DNS, 0 none.
      BestMs: row.best > 0 ? row.best * 10 : null,
      AverageMs: row.average > 0 ? row.average * 10 : null,
      BestIsDNF: row.best < 0,
      AverageIsDNF: row.average < 0,
      FormatID: row.formatID,
      SingleRecord: row.singleRecord,
      AverageRecord: row.averageRecord,
      SolveCount: attempts.length,
      Day: toUtcDayKey(row.happenedAt),
    });
    comp.SolveCount += attempts.length;
  }

  const updatedAt = nowIso();
  return Array.from(byCompetition.values()).map((comp) => ({
    ...comp,
    Events: Array.from(new Set(comp.Rounds.map((round) => round.Event))),
    UpdatedAt: updatedAt,
  }));
}

function extractWcaResultEntries(payload, competitionDateMap = null) {
  const resolvedCompetitionDateMap =
    competitionDateMap instanceof Map ? competitionDateMap : buildWcaCompetitionDateMap(payload);
  const queue = [payload];
  const seen = new Set();
  const rows = [];
  const rowSignatures = new Set();

  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object") continue;
    if (seen.has(current)) continue;
    seen.add(current);

    if (Array.isArray(current)) {
      for (const item of current) queue.push(item);
      continue;
    }

    const eventCode = getWcaEventCode(
      current.event_id || current.eventId || current.event?.id || current.event
    );
    const attemptValues = getWcaAttemptValues(current);
    if (eventCode && attemptValues.length) {
      const happenedAt = getWcaResultDate(current, resolvedCompetitionDateMap);
      const signature = JSON.stringify({
        eventCode,
        attemptValues,
        happenedAt: happenedAt?.toISOString?.() || "",
        noteLabel: getWcaCompetitionLabel(current),
      });

      if (!rowSignatures.has(signature)) {
        rowSignatures.add(signature);
        rows.push({
          eventCode,
          attemptValues,
          happenedAt,
          noteLabel: getWcaCompetitionLabel(current),
          competitionID: getWcaCompetitionID(current),
          roundTypeID: getWcaRoundTypeID(current),
          pos: Number.isFinite(Number(current?.pos)) ? Number(current.pos) : null,
          best: Number.isFinite(Number(current?.best)) ? Number(current.best) : null,
          average: Number.isFinite(Number(current?.average)) ? Number(current.average) : null,
          formatID: String(current?.format_id || current?.formatId || "").trim() || null,
          singleRecord: String(current?.regional_single_record || "").trim() || null,
          averageRecord: String(current?.regional_average_record || "").trim() || null,
        });
      }
    }

    for (const value of Object.values(current)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }

  return rows;
}

function buildWcaImportSolves(rows, settings = {}) {
  const orderedRows = [...(Array.isArray(rows) ? rows : [])].sort((a, b) => {
    const aTime = Number(a?.happenedAt?.getTime?.()) || 0;
    const bTime = Number(b?.happenedAt?.getTime?.()) || 0;
    if (aTime !== bTime) return aTime - bTime;
    return String(a?.noteLabel || "").localeCompare(String(b?.noteLabel || ""));
  });
  const grouped = new Map();
  const skippedEvents = new Set();
  let timestampSeed = Date.now();

  const solveSource = String(settings?.wcaImportSolveSource || "WCA").trim();
  const sessionByEvent =
    settings?.wcaImportSessionByEvent && typeof settings.wcaImportSessionByEvent === "object"
      ? settings.wcaImportSessionByEvent
      : {};

  for (const row of orderedRows) {
    const eventCode = String(row?.eventCode || "").trim();
    if (!WCA_SUPPORTED_IMPORT_EVENTS.has(eventCode)) {
      if (eventCode) skippedEvents.add(eventCode);
      continue;
    }

    const sessionID = normalizeSessionID(sessionByEvent[eventCode] || "main");
    const bucketKey = `${eventCode}#${sessionID}`;
    const existing = grouped.get(bucketKey) || {
      event: eventCode,
      sessionID,
      solves: [],
    };

    const baseTime =
      row?.happenedAt && Number.isFinite(row.happenedAt.getTime())
        ? row.happenedAt.getTime()
        : timestampSeed;

    const notePrefix = row?.noteLabel ? `WCA import · ${row.noteLabel}` : "WCA import";
    const tags = {
      ...(solveSource ? { SolveSource: solveSource } : {}),
      ...(row?.competitionID
        ? { Competition: row.competitionID, CompetitionRound: row.roundTypeID || null }
        : {}),
    };

    const attempts = Array.isArray(row?.attemptValues) ? row.attemptValues : [];
    for (let i = 0; i < attempts.length; i++) {
      const parsed = parseWcaAttemptValue(attempts[i]);
      if (!parsed) continue;

      existing.solves.push({
        rawTimeMs: parsed.rawTimeMs,
        penalty: parsed.penalty,
        scramble: "",
        note: notePrefix,
        datetime: new Date(baseTime + i * 1000).toISOString(),
        tags,
      });
    }

    timestampSeed = Math.max(timestampSeed + attempts.length + 1, baseTime + attempts.length + 1);
    grouped.set(bucketKey, existing);
  }

  return {
    groups: Array.from(grouped.values()),
    skippedEvents: Array.from(skippedEvents.values()),
  };
}

function buildWcaSolveSignature(input) {
  const createdAt = String(
    input?.datetime || input?.createdAt || input?.created_at || input?.CreatedAt || ""
  ).trim();
  const rawTimeMs = Number(input?.rawTimeMs ?? input?.RawTimeMs);
  const penalty = normalizePenalty(input?.penalty ?? input?.Penalty ?? null) || "";
  const note = String(input?.note ?? input?.Note ?? "").trim();

  return `${createdAt}|${Number.isFinite(rawTimeMs) ? rawTimeMs : "NaN"}|${penalty}|${note}`;
}

async function getSolveItem(userID, solveSKOrTimestamp) {
  const raw = String(solveSKOrTimestamp || "").trim();
  const sk = raw.startsWith("SOLVE#") ? raw : `SOLVE#${raw}`;

  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userID}`, SK: sk },
    })
  );

  return out.Item || null;
}

function solveContribution(solve) {
  if (!solve) return null;
  const penalty = normalizePenalty(solve.Penalty);
  const finalMs = getFinalTimeMs(solve);
  return {
    total: 1,
    included: Number.isFinite(finalMs) ? 1 : 0,
    dnf: penalty === "DNF" ? 1 : 0,
    plus2: penalty === "+2" ? 1 : 0,
    sum: Number.isFinite(finalMs) ? finalMs : 0,
    sumSq: Number.isFinite(finalMs) ? finalMs * finalMs : 0,
  };
}

function applyCoreDelta(prevStats, removeSolve = null, addSolve = null) {
  const next = {
    SolveCountTotal: Number(prevStats.SolveCountTotal || 0),
    SolveCountIncluded: Number(prevStats.SolveCountIncluded || 0),
    DNFCount: Number(prevStats.DNFCount || 0),
    Plus2Count: Number(prevStats.Plus2Count || 0),
    SumFinalTimeMs: Number(prevStats.SumFinalTimeMs || 0),
  };
  // Std dev is derived from this; legacy rows without it keep it unset until a
  // rebuild rather than starting a partial sum here.
  const prevSumSq = Number(prevStats.SumFinalTimeSqMs);
  const trackSumSq = prevStats.SumFinalTimeSqMs != null && Number.isFinite(prevSumSq);
  if (trackSumSq) next.SumFinalTimeSqMs = prevSumSq;

  const remove = solveContribution(removeSolve);
  if (remove) {
    next.SolveCountTotal -= remove.total;
    next.SolveCountIncluded -= remove.included;
    next.DNFCount -= remove.dnf;
    next.Plus2Count -= remove.plus2;
    next.SumFinalTimeMs -= remove.sum;
    if (trackSumSq) next.SumFinalTimeSqMs -= remove.sumSq;
  }

  const add = solveContribution(addSolve);
  if (add) {
    next.SolveCountTotal += add.total;
    next.SolveCountIncluded += add.included;
    next.DNFCount += add.dnf;
    next.Plus2Count += add.plus2;
    next.SumFinalTimeMs += add.sum;
    if (trackSumSq) next.SumFinalTimeSqMs += add.sumSq;
  }

  next.SolveCountTotal = Math.max(0, next.SolveCountTotal);
  next.SolveCountIncluded = Math.max(0, next.SolveCountIncluded);
  next.DNFCount = Math.max(0, next.DNFCount);
  next.Plus2Count = Math.max(0, next.Plus2Count);
  next.SumFinalTimeMs = Math.max(0, next.SumFinalTimeMs);
  if (trackSumSq) next.SumFinalTimeSqMs = Math.max(0, next.SumFinalTimeSqMs);
  next.MeanMs =
    next.SolveCountIncluded > 0
      ? Math.round(next.SumFinalTimeMs / next.SolveCountIncluded)
      : null;

  return next;
}

function padRankTimeMs(ms) {
  const n = Number.isFinite(Number(ms)) ? Math.max(0, Math.floor(Number(ms))) : 0;
  return String(n).padStart(12, "0");
}

function getSolveIdentityParts(solve) {
  const parsed = parseSolveSK(solve?.SK || "");
  return {
    createdAt: String(solve?.CreatedAt || parsed.createdAt || ""),
    solveID: String(solve?.SolveID || parsed.solveID || ""),
  };
}

function buildSingleRankItemsForSolve(userID, solve) {
  const finalMs = getFinalTimeMs(solve);
  if (!Number.isFinite(finalMs)) return [];

  const ev = normalizeEvent(solve?.Event);
  const sid = normalizeSessionID(solve?.SessionID || "main");
  const solveSK = String(solve?.SK || "").trim();
  if (!ev || !solveSK) return [];

  const { createdAt, solveID } = getSolveIdentityParts(solve);
  const rankTime = padRankTimeMs(finalMs);
  const solveIdPart = solveID || "nosolveid";

  const base = {
    PK: `USER#${userID}`,
    ItemType: "SINGLERANK",
    Event: ev,
    SessionID: sid,
    FinalTimeMs: Number(finalMs),
    // Penalty is denormalized onto the rank item so scope minimums that are
    // restricted to a penalty class (currently Plus2BestMs) can be answered by
    // a filtered query on this index instead of rescanning every solve.
    Penalty: normalizePenalty(solve?.Penalty) || "",
    SolveSK: solveSK,
    SolveID: solveID || null,
    CreatedAt: createdAt || null,
    UpdatedAt: nowIso(),
  };

  return [
    {
      ...base,
      RankScope: "EVENT",
      SK: `SINGLERANK#EVENT#${ev}#${rankTime}#${createdAt}#${solveIdPart}`,
    },
    {
      ...base,
      RankScope: "SESSION",
      SK: `SINGLERANK#SESSION#${ev}#${sid}#${rankTime}#${createdAt}#${solveIdPart}`,
    },
  ];
}

async function syncSingleRankItemsForMutation({ userID, oldSolve = null, newSolve = null }) {
  const oldItems = buildSingleRankItemsForSolve(userID, oldSolve);
  const newItems = buildSingleRankItemsForSolve(userID, newSolve);

  const oldMap = new Map(oldItems.map((it) => [String(it.SK), it]));
  const newMap = new Map(newItems.map((it) => [String(it.SK), it]));

  const requests = [];

  for (const [oldSK, oldItem] of oldMap.entries()) {
    if (!newMap.has(oldSK)) {
      requests.push({
        DeleteRequest: {
          Key: { PK: oldItem.PK, SK: oldItem.SK },
        },
      });
    }
  }

  for (const [newSK, newItem] of newMap.entries()) {
    if (!oldMap.has(newSK)) {
      requests.push({
        PutRequest: {
          Item: newItem,
        },
      });
    }
  }

  await batchWriteRequestsWithRetry(requests);
}

function buildReplaceSolveAndTagRequests(oldSolveItem, newSolveItem) {
  const oldTagItems = buildSolveTagItems(oldSolveItem);
  const newTagItems = buildSolveTagItems(newSolveItem);
  const keyOf = (it) => `${it.PK}|${it.SK}`;
  const tagFingerprint = (it) =>
    [
      it?.GSI3PK || "",
      it?.GSI3SK || "",
      it?.Event || "",
      it?.SessionID || "",
      it?.TagKey || "",
      it?.TagValue || "",
      it?.SolvePK || "",
      it?.SolveSK || "",
      it?.SolveID || "",
      it?.CreatedAt || "",
    ].join("|");

  const oldSolveKey = keyOf(oldSolveItem);
  const newSolveKey = keyOf(newSolveItem);
  const oldTagMap = new Map(oldTagItems.map((item) => [keyOf(item), item]));
  const newTagMap = new Map(newTagItems.map((item) => [keyOf(item), item]));
  const requests = [];

  if (oldSolveKey !== newSolveKey) {
    requests.push({
      DeleteRequest: {
        Key: { PK: oldSolveItem.PK, SK: oldSolveItem.SK },
      },
    });
  }

  for (const [oldKey, oldItem] of oldTagMap.entries()) {
    if (!newTagMap.has(oldKey)) {
      requests.push({
        DeleteRequest: {
          Key: { PK: oldItem.PK, SK: oldItem.SK },
        },
      });
    }
  }

  requests.push({ PutRequest: { Item: newSolveItem } });

  for (const [newKey, newItem] of newTagMap.entries()) {
    const prior = oldTagMap.get(newKey);
    if (!prior || tagFingerprint(prior) !== tagFingerprint(newItem)) {
      requests.push({ PutRequest: { Item: newItem } });
    }
  }

  return requests;
}

function buildSingleRankMutationRequests({ userID, oldSolve = null, newSolve = null }) {
  const oldItems = buildSingleRankItemsForSolve(userID, oldSolve);
  const newItems = buildSingleRankItemsForSolve(userID, newSolve);

  const oldMap = new Map(oldItems.map((it) => [String(it.SK), it]));
  const newMap = new Map(newItems.map((it) => [String(it.SK), it]));
  const requests = [];

  for (const [oldSK, oldItem] of oldMap.entries()) {
    if (!newMap.has(oldSK)) {
      requests.push({
        DeleteRequest: {
          Key: { PK: oldItem.PK, SK: oldItem.SK },
        },
      });
    }
  }

  for (const [newSK, newItem] of newMap.entries()) {
    if (!oldMap.has(newSK)) {
      requests.push({
        PutRequest: {
          Item: newItem,
        },
      });
    }
  }

  return requests;
}

async function getTopSinglesForScope({ userID, event, sessionID = null, limit = 10 }) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const max = Math.max(1, Math.min(TOP_RESULTS_MAX, Number(limit || 10)));
  const prefix = sid
    ? `SINGLERANK#SESSION#${ev}#${sid}#`
    : `SINGLERANK#EVENT#${ev}#`;

  let cursor = undefined;
  const out = [];

  while (out.length < max) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        ConsistentRead: true,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :skPrefix)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":skPrefix": prefix,
        },
        ScanIndexForward: true,
        ExclusiveStartKey: cursor,
        Limit: Math.min(100, max - out.length),
      })
    );

    const items = res?.Items || [];
    out.push(...items);
    cursor = res?.LastEvaluatedKey;
    if (!cursor) break;
  }

  return out.slice(0, max);
}

function getSingleRankPrefix(event, sessionID = null) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  return sid ? `SINGLERANK#SESSION#${ev}#${sid}#` : `SINGLERANK#EVENT#${ev}#`;
}

// Best (fastest) +2 solve in a scope. SINGLERANK is ordered by final time, so
// the first item matching the penalty filter is the minimum; in practice that
// is found within the first page or two.
async function getPlus2BestForScope({ userID, event, sessionID = null }) {
  const prefix = getSingleRankPrefix(event, sessionID);

  let cursor;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        ConsistentRead: true,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :skPrefix)",
        FilterExpression: "Penalty = :plus2",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":skPrefix": prefix,
          ":plus2": "+2",
        },
        ScanIndexForward: true,
        ExclusiveStartKey: cursor,
        Limit: 200,
      })
    );

    const hit = (res?.Items || [])[0];
    if (hit) {
      return {
        Plus2BestMs: Number.isFinite(Number(hit.FinalTimeMs)) ? Number(hit.FinalTimeMs) : null,
        Plus2BestSolveSK: hit.SolveSK || null,
        Plus2BestAt: hit.CreatedAt || null,
      };
    }
    cursor = res?.LastEvaluatedKey;
  } while (cursor);

  return { Plus2BestMs: null, Plus2BestSolveSK: null, Plus2BestAt: null };
}

// Slowest included single in a scope: the same ordered index read backwards.
async function getWorstSingleForScope({ userID, event, sessionID = null }) {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      ConsistentRead: true,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :skPrefix)",
      ExpressionAttributeValues: {
        ":pk": `USER#${userID}`,
        ":skPrefix": getSingleRankPrefix(event, sessionID),
      },
      ScanIndexForward: false,
      Limit: 1,
    })
  );

  const worst = (res?.Items || [])[0];
  if (!worst) return { WorstSingleMs: null, WorstSingleSolveSK: null };

  return {
    WorstSingleMs: Number.isFinite(Number(worst.FinalTimeMs)) ? Number(worst.FinalTimeMs) : null,
    WorstSingleSolveSK: worst.SolveSK || null,
  };
}

function applyTopSinglesToStats(next, topSingles) {
  const items = Array.isArray(topSingles) ? topSingles : [];
  next.TopSingles10 = items.map((it) => ({
    SolveSK: it?.SolveSK || null,
    FinalTimeMs: Number.isFinite(Number(it?.FinalTimeMs)) ? Number(it.FinalTimeMs) : null,
    CreatedAt: it?.CreatedAt || null,
    SessionID: it?.SessionID || null,
  }));

  const best = items[0] || null;
  next.BestSingleMs =
    best && Number.isFinite(Number(best.FinalTimeMs)) ? Number(best.FinalTimeMs) : null;
  next.BestSingleSolveSK = best?.SolveSK || null;
  next.BestSingleAt = best?.CreatedAt || null;
}

function normalizeTopSinglesFromStats(stats, limit = 10) {
  const max = Math.max(1, Math.min(50, Number(limit || 10)));
  return (Array.isArray(stats?.TopSingles10) ? stats.TopSingles10 : [])
    .map((item) => ({
      SolveSK: item?.SolveSK || null,
      FinalTimeMs: Number.isFinite(Number(item?.FinalTimeMs)) ? Number(item.FinalTimeMs) : null,
      CreatedAt: item?.CreatedAt || null,
      SessionID: item?.SessionID || null,
    }))
    .filter((item) => item.SolveSK && Number.isFinite(item.FinalTimeMs))
    .sort(
      (a, b) =>
        Number(a.FinalTimeMs) - Number(b.FinalTimeMs) ||
        String(a.CreatedAt || "").localeCompare(String(b.CreatedAt || ""))
    )
    .slice(0, max);
}

function mergeSolveIntoTopSingles(prevTopSingles, solve, limit = 10) {
  const finalMs = getFinalTimeMs(solve);
  if (!Number.isFinite(finalMs)) {
    return normalizeTopSinglesFromStats({ TopSingles10: prevTopSingles }, limit);
  }

  const next = normalizeTopSinglesFromStats({ TopSingles10: prevTopSingles }, limit);
  next.push({
    SolveSK: solve?.SK || null,
    FinalTimeMs: Number(finalMs),
    CreatedAt: solve?.CreatedAt || null,
    SessionID: solve?.SessionID || null,
  });

  const deduped = Array.from(
    new Map(next.filter((item) => item.SolveSK).map((item) => [item.SolveSK, item])).values()
  );

  deduped.sort(
    (a, b) =>
      Number(a.FinalTimeMs) - Number(b.FinalTimeMs) ||
      String(a.CreatedAt || "").localeCompare(String(b.CreatedAt || ""))
  );
  return deduped.slice(0, Math.max(1, Math.min(50, Number(limit || 10))));
}

function insertSolveIntoOrderedArray(solves, solve, sessionID = null) {
  const input = Array.isArray(solves) ? [...solves] : [];
  if (!solve) return input;

  const key = getScopeSortKeyFromSolve(solve, sessionID);
  let idx = input.findIndex((item) => getScopeSortKeyFromSolve(item, sessionID) > key);
  if (idx === -1) idx = input.length;
  input.splice(idx, 0, solve);
  return input;
}


function normalizeWindowCandidates(candidates, config, k = BEST_CANDIDATES_K) {
  const input = Array.isArray(candidates) ? candidates : [];
  const clean = [];
  for (const c of input) {
    const valueMs = Number(c?.ValueMs);
    const start = String(c?.StartSolveSK || "");
    const members = Array.isArray(c?.MemberSolveSKs)
      ? c.MemberSolveSKs.map((x) => String(x || "")).filter(Boolean)
      : [];
    if (!Number.isFinite(valueMs)) continue;
    if (!start) continue;
    if (members.length !== config.windowSize) continue;
    clean.push({
      ValueMs: Math.round(valueMs),
      StartSolveSK: start,
      MemberSolveSKs: members,
    });
  }

  clean.sort(
    (a, b) => a.ValueMs - b.ValueMs || String(a.StartSolveSK).localeCompare(String(b.StartSolveSK))
  );
  return clean.slice(0, Math.max(1, Number(k || BEST_CANDIDATES_K)));
}

function mergeWindowCandidates({
  prevCandidates,
  nextCandidates,
  config,
  touchedSolveSKs = new Set(),
  k = BEST_CANDIDATES_K,
}) {
  const merged = new Map();

  for (const c of normalizeWindowCandidates(prevCandidates, config, k)) {
    const touches = c.MemberSolveSKs.some((sk) => touchedSolveSKs.has(sk));
    if (touches) continue;
    merged.set(c.StartSolveSK, c);
  }

  for (const c of normalizeWindowCandidates(nextCandidates, config, k)) {
    merged.set(c.StartSolveSK, c);
  }

  const out = Array.from(merged.values());
  out.sort(
    (a, b) => a.ValueMs - b.ValueMs || String(a.StartSolveSK).localeCompare(String(b.StartSolveSK))
  );
  return out.slice(0, Math.max(1, Number(k || BEST_CANDIDATES_K)));
}

function maybePreserveBestForAddOnly(next, prev, { removeSolve = null, addSolve = null } = {}) {
  if (removeSolve || !addSolve) return;

  const prevBestSingleMs = Number(prev?.BestSingleMs);
  const nextBestSingleMs = Number(next?.BestSingleMs);
  if (
    Number.isFinite(prevBestSingleMs) &&
    (!Number.isFinite(nextBestSingleMs) || nextBestSingleMs > prevBestSingleMs)
  ) {
    next.BestSingleMs = prevBestSingleMs;
    next.BestSingleSolveSK =
      prev?.BestSingleSolveSK || next?.BestSingleSolveSK || null;
    next.BestSingleAt = prev?.BestSingleAt || next?.BestSingleAt || null;
  }

  // WorstSingleMs is derived directly in applyIncrementalStatsForScope, which
  // can also repair a stale value downwards; preserving prev here would undo
  // that repair.

  for (const config of CACHED_WINDOW_CONFIGS) {
    const prevValue = Number(prev?.[config.valueField]);
    const nextValue = Number(next?.[config.valueField]);
    if (Number.isFinite(prevValue) && (!Number.isFinite(nextValue) || nextValue > prevValue)) {
      next[config.valueField] = prevValue;
      next[config.startField] = prev?.[config.startField] || next?.[config.startField] || null;
    }
  }
}

function getScopeQueryParts({ userID, event, sessionID = null }) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;

  if (sid) {
    return {
      indexName: "GSI1",
      pkAttr: "GSI1PK",
      skAttr: "GSI1SK",
      pkValue: `SESSION#${userID}#${ev}#${sid}`,
    };
  }

  return {
    indexName: "GSI2",
    pkAttr: "GSI2PK",
    skAttr: "GSI2SK",
    pkValue: `EVENT#${userID}#${ev}`,
  };
}

function getScopeSortKeyFromSolve(solve, sessionID = null) {
  return sessionID ? String(solve?.GSI1SK || "") : String(solve?.GSI2SK || "");
}

function getTagScopeQueryParts({ userID, tagKey, tagValue, event, sessionID = null }) {
  const key = String(tagKey || "").trim();
  const value = String(tagValue || "").trim();
  const tagValueNorm = normalizeTagIndexValue(value);
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const sparseConfig = getSparseTagIndexConfig(key);

  if (!userID || !key || !tagValueNorm || !ev) return null;

  const rangePrefix = sid ? `${ev}#${sid}#` : `${ev}#`;
  const rangeStart = rangePrefix;
  const rangeEnd = `${rangePrefix}\uffff`;

  if (sparseConfig) {
    const pkValue = buildSparseTagIndexPK(key, userID, value);
    if (!pkValue) return null;
    return {
      indexName: sparseConfig.indexName,
      pkAttr: sparseConfig.attr,
      skAttr: "SolveTagSK",
      pkValue,
      hydrate: false,
      event: ev,
      sessionID: sid,
      rangeStart,
      rangeEnd,
    };
  }

  return {
    indexName: "GSI3",
    pkAttr: "GSI3PK",
    skAttr: "GSI3SK",
    pkValue: `TAG#${userID}#${key}#${tagValueNorm}`,
    hydrate: true,
    event: ev,
    sessionID: sid,
    rangeStart,
    rangeEnd,
  };
}

function getTagScopeSortKeyFromSolve(solve) {
  return buildSolveTagSK(solve?.Event, solve?.SessionID, solve?.CreatedAt, solve?.SolveID);
}

async function queryTagScopeItems({
  userID,
  event,
  sessionID = null,
  tagKey,
  tagValue,
  comparator = null,
  anchorSortKey = null,
  scanIndexForward = true,
  limit = 100,
}) {
  const scope = getTagScopeQueryParts({ userID, event, sessionID, tagKey, tagValue });
  if (!scope) return [];

  let keyConditionExpression = `${scope.pkAttr} = :pk AND ${scope.skAttr} BETWEEN :from AND :to`;
  const expressionAttributeValues = {
    ":pk": scope.pkValue,
    ":from": scope.rangeStart,
    ":to": scope.rangeEnd,
  };

  if (comparator && anchorSortKey) {
    if (comparator === "<" || comparator === "<=") {
      expressionAttributeValues[":to"] = anchorSortKey;
    } else if (comparator === ">" || comparator === ">=") {
      expressionAttributeValues[":from"] = anchorSortKey;
    }
  }

  const out = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: scope.indexName,
      KeyConditionExpression: keyConditionExpression,
      ExpressionAttributeValues: expressionAttributeValues,
      ScanIndexForward: scanIndexForward,
      Limit: Math.max(1, Math.min(1000, Number(limit || 100))),
    })
  );

  const items = out?.Items || [];
  if (!scope.hydrate || items.length === 0) {
    if (comparator === "<" || comparator === "<=" || comparator === ">" || comparator === ">=") {
      const cmp = String(anchorSortKey || "");
      return items.filter((solve) => {
        const sortKey = getTagScopeSortKeyFromSolve(solve);
        if (!cmp) return true;
        if (comparator === "<") return sortKey < cmp;
        if (comparator === "<=") return sortKey <= cmp;
        if (comparator === ">") return sortKey > cmp;
        return sortKey >= cmp;
      });
    }
    return items;
  }

  const solveKeys = items
    .map((item) => ({ PK: item?.SolvePK, SK: item?.SolveSK }))
    .filter((item) => item.PK && item.SK);
  const solves = await batchGetItems(solveKeys);
  const solveMap = new Map((solves || []).map((solve) => [`${solve.PK}|${solve.SK}`, solve]));

  const hydrated = items
    .map((item) => solveMap.get(`${item?.SolvePK}|${item?.SolveSK}`))
    .filter(Boolean);

  if (comparator === "<" || comparator === ">" || comparator === ">=" || comparator === "<=") {
    const cmp = String(anchorSortKey || "");
    return hydrated.filter((solve) => {
      const sortKey = getTagScopeSortKeyFromSolve(solve);
      if (!cmp) return true;
      if (comparator === "<") return sortKey < cmp;
      if (comparator === "<=") return sortKey <= cmp;
      if (comparator === ">") return sortKey > cmp;
      return sortKey >= cmp;
    });
  }

  return hydrated;
}

async function queryTagScopeNeighborhood({
  userID,
  event,
  sessionID = null,
  tagKey,
  tagValue,
  anchorSortKey,
  beforeCount,
  afterCount,
  includeAnchor,
}) {
  const beforeLimit = Math.max(0, Number(beforeCount || 0));
  const afterLimit = Math.max(0, Number(afterCount || 0));
  const before = [];
  const after = [];

  if (beforeLimit > 0) {
    const items = await queryTagScopeItems({
      userID,
      event,
      sessionID,
      tagKey,
      tagValue,
      comparator: "<",
      anchorSortKey,
      scanIndexForward: false,
      limit: beforeLimit,
    });
    before.push(...items.reverse());
  }

  if (afterLimit > 0) {
    const items = await queryTagScopeItems({
      userID,
      event,
      sessionID,
      tagKey,
      tagValue,
      comparator: includeAnchor ? ">=" : ">",
      anchorSortKey,
      scanIndexForward: true,
      limit: afterLimit,
    });
    after.push(...items);
  }

  return { before, after };
}

async function queryScopeNeighborhood({
  userID,
  event,
  sessionID = null,
  anchorSortKey,
  beforeCount,
  afterCount,
  includeAnchor,
}) {
  const scope = getScopeQueryParts({ userID, event, sessionID });
  const beforeLimit = Math.max(0, Number(beforeCount || 0));
  const afterLimit = Math.max(0, Number(afterCount || 0));
  const before = [];
  const after = [];

  if (beforeLimit > 0) {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: scope.indexName,
        KeyConditionExpression: `${scope.pkAttr} = :pk AND ${scope.skAttr} < :anchor`,
        ExpressionAttributeValues: {
          ":pk": scope.pkValue,
          ":anchor": anchorSortKey,
        },
        ScanIndexForward: false,
        Limit: beforeLimit,
      })
    );
    before.push(...((out.Items || []).reverse()));
  }

  if (afterLimit > 0) {
    const comparator = includeAnchor ? ">=" : ">";
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: scope.indexName,
        KeyConditionExpression: `${scope.pkAttr} = :pk AND ${scope.skAttr} ${comparator} :anchor`,
        ExpressionAttributeValues: {
          ":pk": scope.pkValue,
          ":anchor": anchorSortKey,
        },
        ScanIndexForward: true,
        Limit: afterLimit,
      })
    );
    after.push(...(out.Items || []));
  }

  return { before, after };
}

function buildBoundaryWindowCandidates(solves, config, boundaryIndex) {
  const input = Array.isArray(solves) ? solves : [];
  const out = [];

  for (let i = 0; i <= input.length - config.windowSize; i++) {
    const endExclusive = i + config.windowSize;
    if (!(i < boundaryIndex && endExclusive > boundaryIndex)) continue;
    out.push(...buildTopWindowCandidatesFromSolves(input.slice(i, endExclusive), config, 1));
  }

  return out;
}

function buildAnchorWindowCandidates(solves, config, anchorSolveSK) {
  const input = Array.isArray(solves) ? solves : [];
  const anchor = String(anchorSolveSK || "");
  if (!anchor) return [];

  const out = [];
  for (let i = 0; i <= input.length - config.windowSize; i++) {
    const slice = input.slice(i, i + config.windowSize);
    const memberSolveSKs = slice.map((s) => String(s?.SK || ""));
    if (!memberSolveSKs.includes(anchor)) continue;
    out.push(...buildTopWindowCandidatesFromSolves(slice, config, 1));
  }

  return out;
}

function dedupeWindowCandidates(candidates, config) {
  const merged = new Map();
  for (const candidate of normalizeWindowCandidates(candidates, config, Number.MAX_SAFE_INTEGER)) {
    const existing = merged.get(candidate.StartSolveSK);
    if (!existing || candidate.ValueMs < existing.ValueMs) {
      merged.set(candidate.StartSolveSK, candidate);
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => a.ValueMs - b.ValueMs || String(a.StartSolveSK).localeCompare(String(b.StartSolveSK))
  );
}

async function getLastSolveAtForScope({ userID, event, sessionID = null }) {
  const items = sessionID
    ? await getLastNSolvesBySession(ddb, TABLE, userID, event, sessionID, 1)
    : await getLastNSolvesByEvent(ddb, TABLE, userID, event, 1);
  return items[0]?.CreatedAt || null;
}

// Earliest solve in a scope. Read forwards off the scope index so a backdated
// import (or deleting the oldest solve) can move FirstSolveAt in either
// direction, which a running minimum against the incoming solve cannot do.
async function getFirstSolveAtForScope({ userID, event, sessionID = null }) {
  const { indexName, pkAttr, pkValue } = getScopeQueryParts({ userID, event, sessionID });

  const out = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: indexName,
      KeyConditionExpression: `${pkAttr} = :pk`,
      ExpressionAttributeValues: { ":pk": pkValue },
      ScanIndexForward: true,
      Limit: 1,
    })
  );

  return (out.Items || [])[0]?.CreatedAt || null;
}

async function getLastSolveAtForTagScope({
  userID,
  event,
  sessionID = null,
  tagKey,
  tagValue,
}) {
  const items = await getLastNSolvesByTag(
    ddb,
    TABLE,
    userID,
    tagKey,
    tagValue,
    { event, sessionID: sessionID || "" },
    1
  );
  return items[0]?.CreatedAt || null;
}

async function getOrBuildStatsBase({
  userID,
  event,
  sessionID = null,
  itemType,
  sk,
}) {
  const existingOut = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userID}`, SK: sk },
      ConsistentRead: true,
    })
  );

  if (existingOut.Item) return existingOut.Item;

  const empty = {
    __synthetic: true,
    PK: `USER#${userID}`,
    SK: sk,
    ItemType: itemType,
    Event: event,
    UpdatedAt: nowIso(),
    stale: false,
    ...buildStatsFromSolves([]),
  };
  if (sessionID) empty.SessionID = sessionID;
  return empty;
}

// Sentinel: another writer updated this scope between our read and our write,
// so everything derived from that read is stale and the attempt must be redone.
const STATS_WRITE_CONFLICT = Symbol("statsWriteConflict");

async function attemptIncrementalStatsForScope({
  userID,
  event,
  sessionID = null,
  removeSolve = null,
  addSolve = null,
}) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const isSession = !!sid;
  const sk = isSession ? `SESSIONSTATS#${ev}#${sid}` : `EVENTSTATS#${ev}`;
  const itemType = isSession ? "SESSIONSTATS" : "EVENTSTATS";

  const prev = await getOrBuildStatsBase({
    userID,
    event: ev,
    sessionID: sid,
    itemType,
    sk,
  });

  const hasWindowCache = CACHED_WINDOW_CONFIGS.every((config) =>
    Array.isArray(prev?.[config.candidatesField])
  );
  if (prev.__synthetic || !hasWindowCache) {
    return sid
      ? recomputeSessionStats(ddb, TABLE, userID, ev, sid)
      : recomputeEventStats(ddb, TABLE, userID, ev);
  }

  const core = applyCoreDelta(prev, removeSolve, addSolve);
  const touchedSolveSKs = new Set(
    [String(removeSolve?.SK || ""), String(addSolve?.SK || "")].filter(Boolean)
  );
  const maxWindowSize = CACHED_WINDOW_CONFIGS.reduce(
    (max, config) => Math.max(max, Number(config.windowSize || 0)),
    0
  );
  const anchorSolve = addSolve || null;
  const anchorSortKey = anchorSolve
    ? getScopeSortKeyFromSolve(anchorSolve, sid)
    : getScopeSortKeyFromSolve(removeSolve, sid);

  const canUseAddFastPath = !removeSolve && !!addSolve;

  const extremesPlan = planScopeExtremeReads({ prev, core, addSolve, removeSolve });
  const { needsFirstSolveAt, needsPlus2Best, needsWorstSingle } = extremesPlan;

  const [
    topSingles,
    lastSolveAt,
    neighborhood,
    queriedFirstSolveAt,
    queriedPlus2Best,
    queriedWorstSingle,
  ] = await Promise.all([
    canUseAddFastPath
      ? Promise.resolve(mergeSolveIntoTopSingles(prev?.TopSingles10, addSolve, 10))
      : getTopSinglesForScope({
          userID,
          event: ev,
          sessionID: isSession ? sid : null,
          limit: 10,
        }),
    canUseAddFastPath
      ? Promise.resolve(
          String(addSolve?.CreatedAt || "") > String(prev?.LastSolveAt || "")
            ? addSolve?.CreatedAt || null
            : prev?.LastSolveAt || addSolve?.CreatedAt || null
        )
      : getLastSolveAtForScope({ userID, event: ev, sessionID: isSession ? sid : null }),
    anchorSortKey
      ? queryScopeNeighborhood({
          userID,
          event: ev,
          sessionID: sid,
          anchorSortKey,
          beforeCount: Math.max(0, maxWindowSize - 1),
          afterCount: addSolve ? maxWindowSize : Math.max(0, maxWindowSize - 1),
          includeAnchor: !!addSolve,
        })
      : Promise.resolve({ before: [], after: [] }),
    needsFirstSolveAt
      ? getFirstSolveAtForScope({ userID, event: ev, sessionID: isSession ? sid : null })
      : Promise.resolve(null),
    needsPlus2Best
      ? getPlus2BestForScope({ userID, event: ev, sessionID: isSession ? sid : null })
      : Promise.resolve(null),
    needsWorstSingle
      ? getWorstSingleForScope({ userID, event: ev, sessionID: isSession ? sid : null })
      : Promise.resolve(null),
  ]);

  const next = {
    ...prev,
    ...core,
    UpdatedAt: nowIso(),
    LastSolveAt: lastSolveAt,
    LastRecomputedAt: nowIso(),
    stale: false,
  };

  applyTopSinglesToStats(next, topSingles);

  applyScopeExtremes(next, {
    prev,
    core,
    addSolve,
    plan: extremesPlan,
    reads: {
      firstSolveAt: queriedFirstSolveAt,
      plus2Best: queriedPlus2Best,
      worstSingle: queriedWorstSingle,
    },
  });

  const combinedNeighborhood = [...(neighborhood?.before || []), ...(neighborhood?.after || [])];
  const boundaryIndex = (neighborhood?.before || []).length;

  for (const config of CACHED_WINDOW_CONFIGS) {
    const localCandidates = addSolve
      ? buildAnchorWindowCandidates(combinedNeighborhood, config, addSolve.SK)
      : buildBoundaryWindowCandidates(combinedNeighborhood, config, boundaryIndex);

    const mergedCandidates = mergeWindowCandidates({
      prevCandidates: prev?.[config.candidatesField],
      nextCandidates: dedupeWindowCandidates(localCandidates, config),
      config,
      touchedSolveSKs,
      k: 10,
    });

    next[config.candidatesField] = mergedCandidates;
    next[config.valueField] = mergedCandidates[0]?.ValueMs ?? null;
    next[config.startField] = mergedCandidates[0]?.StartSolveSK || null;

    const shouldExist = Number(core.SolveCountTotal || 0) >= Number(config.windowSize || 0);
    if (shouldExist && mergedCandidates.length === 0) {
      return sid
        ? recomputeSessionStats(ddb, TABLE, userID, ev, sid)
        : recomputeEventStats(ddb, TABLE, userID, ev);
    }
  }

  maybePreserveBestForAddOnly(next, prev, { removeSolve, addSolve });

  // Everything above was derived from `prev`, which we read a few round trips
  // ago. Publish it only if nobody else has written this scope in the meantime;
  // otherwise our counters are built on a stale base and would drop the other
  // writer's solve entirely. Legacy rows carry no version yet, so the first
  // writer to stamp one wins and the loser retries against the stamped row.
  const prevStatsVersion = Number(prev?.StatsVersion);
  const hasPrevStatsVersion = Number.isFinite(prevStatsVersion);
  next.StatsVersion = (hasPrevStatsVersion ? prevStatsVersion : 0) + 1;
  const sortKeyField = isSession ? "GSI1SK" : "GSI2SK";
  next.SolveHistory = nextSolveHistory(
    prev,
    next.StatsVersion,
    journalKeysForMutation({
      removed: removeSolve && toSlimSolve(removeSolve, sortKeyField),
      added: addSolve && toSlimSolve(addSolve, sortKeyField),
      lastSolveAt: prev?.LastSolveAt,
    })
  );

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: next,
        ConditionExpression: hasPrevStatsVersion
          ? "StatsVersion = :expected"
          : "attribute_not_exists(StatsVersion)",
        ...(hasPrevStatsVersion
          ? { ExpressionAttributeValues: { ":expected": prevStatsVersion } }
          : {}),
      })
    );
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") return STATS_WRITE_CONFLICT;
    throw e;
  }

  return next;
}

// Two solves saved at once against the same session used to each read the same
// counters and each write them back, silently losing one of the two. The
// conditional write above now catches that.
//
// The response to a conflict is a full recompute rather than a retry of the
// delta. Retrying looks cheaper but is not safe: the writer that beat us may
// have been a recompute that already counted this very solve, and re-applying
// the delta on top of that row would count it twice. A rebuild from the solves
// themselves cannot be wrong either way.
// One background rebuild per stats scope at a time. A request that lands while
// one is running asks for another pass afterwards instead of starting a second
// full scan, so a burst of moves on a 50k-solve event costs at most two scans.
const backgroundStatsRebuilds = new Map();
// When each scope's last background rebuild finished; see
// applyIncrementalStatsForScope for why a just-finished one still matters.
const backgroundStatsRebuildFinishedAt = new Map();
const BACKGROUND_STATS_REBUILD_GRACE_MS = 10000;

function backgroundStatsRebuildKey(userID, ev, sid) {
  return `${userID}|${ev}|${sid || ""}`;
}

function queueBackgroundStatsRebuild(userID, event, sessionID = null) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  if (!userID || !ev) return;
  const key = backgroundStatsRebuildKey(userID, ev, sid);
  const running = backgroundStatsRebuilds.get(key);
  if (running) {
    running.again = true;
    return;
  }
  const entry = { again: false };
  backgroundStatsRebuilds.set(key, entry);
  runInBackground(`statsRebuild:${key}`, async () => {
    try {
      do {
        entry.again = false;
        await (sid
          ? recomputeSessionStats(ddb, TABLE, userID, ev, sid)
          : recomputeEventStats(ddb, TABLE, userID, ev));
      } while (entry.again);
    } finally {
      backgroundStatsRebuilds.delete(key);
      backgroundStatsRebuildFinishedAt.set(key, Date.now());
      for (const [k, at] of backgroundStatsRebuildFinishedAt) {
        if (Date.now() - at > BACKGROUND_STATS_REBUILD_GRACE_MS) backgroundStatsRebuildFinishedAt.delete(k);
      }
    }
  });
}

function hasRecentBackgroundStatsRebuild(userID, ev, sid) {
  const key = backgroundStatsRebuildKey(userID, ev, sid);
  if (backgroundStatsRebuilds.has(key)) return true;
  const finishedAt = backgroundStatsRebuildFinishedAt.get(key);
  return Number.isFinite(finishedAt) && Date.now() - finishedAt <= BACKGROUND_STATS_REBUILD_GRACE_MS;
}

async function applyIncrementalStatsForScope({
  userID,
  event,
  sessionID = null,
  removeSolve = null,
  addSolve = null,
}) {
  const result = await attemptIncrementalStatsForScope({
    userID,
    event,
    sessionID,
    removeSolve,
    addSolve,
  });

  if (result !== STATS_WRITE_CONFLICT) return result;

  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;

  // The writer we lost to may be a background rebuild (queued by a solve
  // move) or an import's finalize recomputing this scope. Rebuilding inline
  // here would put that same full scan -- ~25s on a 50k-solve event -- back on
  // this request. Ask the background job for one more pass instead (it
  // re-reads every solve, this one included) and answer with the row as it
  // stands now.
  if (hasRecentBackgroundStatsRebuild(userID, ev, sid) || liveSolveTrackers.has(String(userID))) {
    queueBackgroundStatsRebuild(userID, ev, sid);
    const current = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: {
          PK: `USER#${userID}`,
          SK: sid ? `SESSIONSTATS#${ev}#${sid}` : `EVENTSTATS#${ev}`,
        },
        ConsistentRead: true,
      })
    );
    return current.Item || null;
  }

  console.warn(
    `applyIncrementalStatsForScope: concurrent write to ${userID} ${ev} ${sid || "(event scope)"}; rebuilding the scope from its solves`
  );

  return sid
    ? recomputeSessionStats(ddb, TABLE, userID, ev, sid)
    : recomputeEventStats(ddb, TABLE, userID, ev);
}

async function getOrBuildTagStatsBase({
  userID,
  event,
  sessionID = null,
  tagKey,
  tagValue,
}) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const key = String(tagKey || "").trim();
  const value = String(tagValue || "").trim();
  const sk = buildTagStatsSK(ev, sid, key, value);

  const existingOut = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userID}`, SK: sk },
      ConsistentRead: true,
    })
  );

  if (existingOut.Item) return existingOut.Item;

  const empty = {
    __synthetic: true,
    PK: `USER#${userID}`,
    SK: sk,
    ItemType: "TAGSTATS",
    Event: ev,
    TagKey: key,
    TagValue: value,
    TagValueNorm: normalizeTagIndexValue(value),
    UpdatedAt: nowIso(),
    stale: false,
    ...buildStatsFromSolves([]),
  };
  if (sid) empty.SessionID = sid;
  return empty;
}

async function attemptIncrementalTagStatsForScope({
  userID,
  event,
  sessionID = null,
  tagKey,
  tagValue,
  removeSolves = [],
  addSolves = [],
}) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const key = String(tagKey || "").trim();
  const value = String(tagValue || "").trim();
  const tagValueNorm = normalizeTagIndexValue(value);

  if (!userID || !ev || !key || !tagValueNorm) return null;

  const prev = await getOrBuildTagStatsBase({
    userID,
    event: ev,
    sessionID: sid,
    tagKey: key,
    tagValue: value,
  });

  const hasWindowCache = CACHED_WINDOW_CONFIGS.every((config) =>
    Array.isArray(prev?.[config.candidatesField])
  );
  if (prev.__synthetic || !hasWindowCache) {
    return recomputeTagStats(ddb, TABLE, userID, ev, sid, key, value);
  }

  const removes = (Array.isArray(removeSolves) ? removeSolves : []).filter(Boolean);
  const adds = (Array.isArray(addSolves) ? addSolves : []).filter(Boolean);

  // Removing the solve that holds a scope extreme loosens it, and the new
  // value is not derivable from what is cached here, so the scope is rebuilt.
  // Plus2Best and FirstSolveAt are in this list for the same reason the best
  // and worst singles are; leaving them out is what let them go stale.
  const removedRecordHolder =
    removes.some((solve) => String(solve?.SK || "") === String(prev?.BestSingleSolveSK || "")) ||
    removes.some((solve) => String(solve?.SK || "") === String(prev?.WorstSingleSolveSK || "")) ||
    removes.some((solve) => String(solve?.SK || "") === String(prev?.Plus2BestSolveSK || "")) ||
    removes.some(
      (solve) =>
        normalizePenalty(solve?.Penalty) === "+2" && !prev?.Plus2BestSolveSK
    ) ||
    removes.some(
      (solve) =>
        !!String(prev?.FirstSolveAt || "").trim() &&
        String(solve?.CreatedAt || "") === String(prev.FirstSolveAt)
    );

  if (removedRecordHolder) {
    return recomputeTagStats(ddb, TABLE, userID, ev, sid, key, value);
  }

  let core = prev;
  for (const solve of removes) core = applyCoreDelta(core, solve, null);
  for (const solve of adds) core = applyCoreDelta(core, null, solve);

  const touchedSolveSKs = new Set(
    [...removes, ...adds].map((solve) => String(solve?.SK || "")).filter(Boolean)
  );
  const maxWindowSize = CACHED_WINDOW_CONFIGS.reduce(
    (max, config) => Math.max(max, Number(config.windowSize || 0)),
    0
  );

  const anchors = [
    ...removes.map((solve) => ({ type: "remove", solve })),
    ...adds.map((solve) => ({ type: "add", solve })),
  ];

  const [lastSolveAt, neighborhoods] = await Promise.all([
    getLastSolveAtForTagScope({
      userID,
      event: ev,
      sessionID: sid,
      tagKey: key,
      tagValue: value,
    }),
    Promise.all(
      anchors.map(async ({ type, solve }) => {
        const anchorSortKey = getTagScopeSortKeyFromSolve(solve);
        if (!anchorSortKey) return { type, solve, before: [], after: [] };
        const neighborhood = await queryTagScopeNeighborhood({
          userID,
          event: ev,
          sessionID: sid,
          tagKey: key,
          tagValue: value,
          anchorSortKey,
          beforeCount: Math.max(0, maxWindowSize - 1),
          afterCount: type === "add" ? maxWindowSize : Math.max(0, maxWindowSize - 1),
          includeAnchor: type === "add",
        });
        return { type, solve, ...neighborhood };
      })
    ),
  ]);

  const next = {
    ...prev,
    ...core,
    UpdatedAt: nowIso(),
    LastSolveAt: lastSolveAt,
    LastRecomputedAt: nowIso(),
    stale: false,
  };

  if (next.SolveCountIncluded <= 0) {
    next.BestSingleMs = null;
    next.BestSingleSolveSK = null;
    next.BestSingleAt = null;
    next.WorstSingleMs = null;
    next.WorstSingleSolveSK = null;
  }

  if (Number(next.Plus2Count || 0) <= 0) {
    next.Plus2BestMs = null;
    next.Plus2BestSolveSK = null;
    next.Plus2BestAt = null;
  }

  if (Number(next.SolveCountTotal || 0) <= 0) {
    next.FirstSolveAt = null;
  }

  for (const solve of adds) {
    // FirstSolveAt covers every solve, including DNFs, so it is folded in
    // before the included-only extremes below.
    next.FirstSolveAt = minIsoTimestamp(next.FirstSolveAt, solve?.CreatedAt);

    const finalMs = getFinalTimeMs(solve);
    if (!Number.isFinite(finalMs)) continue;

    if (
      next.BestSingleMs == null ||
      finalMs < next.BestSingleMs ||
      (finalMs === next.BestSingleMs &&
        String(solve?.CreatedAt || "") < String(next.BestSingleAt || ""))
    ) {
      next.BestSingleMs = finalMs;
      next.BestSingleSolveSK = solve?.SK || null;
      next.BestSingleAt = solve?.CreatedAt || null;
    }

    if (next.WorstSingleMs == null || finalMs > next.WorstSingleMs) {
      next.WorstSingleMs = finalMs;
      next.WorstSingleSolveSK = solve?.SK || null;
    }

    if (
      normalizePenalty(solve?.Penalty) === "+2" &&
      (next.Plus2BestMs == null || finalMs < next.Plus2BestMs)
    ) {
      next.Plus2BestMs = finalMs;
      next.Plus2BestSolveSK = solve?.SK || null;
      next.Plus2BestAt = solve?.CreatedAt || null;
    }
  }

  for (const config of CACHED_WINDOW_CONFIGS) {
    const localCandidates = [];

    for (const neighborhood of neighborhoods) {
      const combined = [...(neighborhood.before || []), ...(neighborhood.after || [])];
      if (neighborhood.type === "add") {
        localCandidates.push(
          ...buildAnchorWindowCandidates(combined, config, neighborhood.solve?.SK)
        );
      } else {
        localCandidates.push(
          ...buildBoundaryWindowCandidates(combined, config, (neighborhood.before || []).length)
        );
      }
    }

    const mergedCandidates = mergeWindowCandidates({
      prevCandidates: prev?.[config.candidatesField],
      nextCandidates: dedupeWindowCandidates(localCandidates, config),
      config,
      touchedSolveSKs,
      k: 10,
    });

    next[config.candidatesField] = mergedCandidates;
    next[config.valueField] = mergedCandidates[0]?.ValueMs ?? null;
    next[config.startField] = mergedCandidates[0]?.StartSolveSK || null;

    const shouldExist = Number(core.SolveCountTotal || 0) >= Number(config.windowSize || 0);
    if (shouldExist && mergedCandidates.length === 0) {
      return recomputeTagStats(ddb, TABLE, userID, ev, sid, key, value);
    }
  }

  const item = {
    PK: `USER#${userID}`,
    SK: buildTagStatsSK(ev, sid, key, value),
    ItemType: "TAGSTATS",
    Event: ev,
    TagKey: key,
    TagValue: value,
    TagValueNorm: tagValueNorm,
    UpdatedAt: nowIso(),
    stale: false,
    ...next,
  };
  if (sid) item.SessionID = sid;

  const prevStatsVersion = Number(prev?.StatsVersion);
  const hasPrevStatsVersion = Number.isFinite(prevStatsVersion);
  item.StatsVersion = (hasPrevStatsVersion ? prevStatsVersion : 0) + 1;

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: item,
        ConditionExpression: hasPrevStatsVersion
          ? "StatsVersion = :expected"
          : "attribute_not_exists(StatsVersion)",
        ...(hasPrevStatsVersion
          ? { ExpressionAttributeValues: { ":expected": prevStatsVersion } }
          : {}),
      })
    );
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") return STATS_WRITE_CONFLICT;
    throw e;
  }

  return item;
}

// Same conflict handling as the session/event scopes, and for the same reason:
// a solve carrying several tags fans out to several of these rows at once, so
// they contend, and re-applying a delta over a row someone else rebuilt would
// double count.
async function applyIncrementalTagStatsForScope(args) {
  const result = await attemptIncrementalTagStatsForScope(args);
  if (result !== STATS_WRITE_CONFLICT) return result;

  const userID = String(args?.userID || "").trim();
  const ev = normalizeEvent(args?.event);
  const sid = args?.sessionID ? normalizeSessionID(args.sessionID) : null;
  const key = String(args?.tagKey || "").trim();
  const value = String(args?.tagValue || "").trim();

  console.warn(
    `applyIncrementalTagStatsForScope: concurrent write to ${userID} ${ev} ${key}=${value}; rebuilding the scope from its solves`
  );

  return recomputeTagStats(ddb, TABLE, userID, ev, sid, key, value);
}

function buildTagStatsDirtySK(event, sessionID = null, tagKey, tagValue) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const key = String(tagKey || "").trim();
  const valueNorm = normalizeTagIndexValue(tagValue);

  if (!ev || !key || !valueNorm) return "";

  return sid
    ? `TAGSTATSDIRTY#${ev}#${sid}#${key}#${valueNorm}`
    : `TAGSTATSDIRTY#${ev}#${key}#${valueNorm}`;
}

function addTagScopeMutation(plan, solve, direction) {
  if (!solve) return;
  const event = normalizeEvent(solve.Event);
  const sessionID = normalizeSessionID(solve.SessionID);

  for (const pair of getSolveTagPairsFromItem(solve)) {
    const tagKey = String(pair?.key || "").trim();
    const tagValue = String(pair?.value || "").trim();
    if (!event || !sessionID || !tagKey || !tagValue) continue;

    const scopes = [
      { scopeKey: `TS|${event}|${sessionID}|${tagKey}|${tagValue}`, event, sessionID, tagKey, tagValue },
      { scopeKey: `TE|${event}|${tagKey}|${tagValue}`, event, sessionID: null, tagKey, tagValue },
    ];

    for (const scope of scopes) {
      const existing = plan.get(scope.scopeKey) || {
        event: scope.event,
        sessionID: scope.sessionID,
        tagKey: scope.tagKey,
        tagValue: scope.tagValue,
        removeSolves: [],
        addSolves: [],
      };
      if (direction === "remove") existing.removeSolves.push(solve);
      if (direction === "add") existing.addSolves.push(solve);
      plan.set(scope.scopeKey, existing);
    }
  }
}

async function markTagStatsScopeDirty({ userID, event, sessionID = null, tagKey, tagValue }) {
  const ev = normalizeEvent(event);
  const sid = sessionID ? normalizeSessionID(sessionID) : null;
  const key = String(tagKey || "").trim();
  const value = String(tagValue || "").trim();
  const dirtySK = buildTagStatsDirtySK(ev, sid, key, value);

  if (!userID || !ev || !key || !value || !dirtySK) return null;

  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        PK: `USER#${userID}`,
        SK: dirtySK,
        ItemType: "TAGSTATSDIRTY",
        Event: ev,
        ...(sid ? { SessionID: sid } : {}),
        TagKey: key,
        TagValue: value,
        TagValueNorm: normalizeTagIndexValue(value),
        UpdatedAt: nowIso(),
      },
    })
  );
  return true;
}

async function markTagStatsScopesDirty(userID, tagScopeMutations) {
  const scopes = Array.from(tagScopeMutations?.values?.() || []);
  if (!userID || scopes.length === 0) return [];

  return Promise.all(
    scopes.map((scope) =>
      markTagStatsScopeDirty({
        userID,
        event: scope.event,
        sessionID: scope.sessionID,
        tagKey: scope.tagKey,
        tagValue: scope.tagValue,
      })
    )
  );
}

async function clearTagStatsScopeDirty({ userID, event, sessionID = null, tagKey, tagValue }) {
  const dirtySK = buildTagStatsDirtySK(event, sessionID, tagKey, tagValue);
  if (!userID || !dirtySK) return false;

  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: {
        PK: `USER#${userID}`,
        SK: dirtySK,
      },
    })
  );
  return true;
}

function buildTagScopeMutationsForSolveMutation(oldSolve = null, newSolve = null) {
  const tagScopeMutations = new Map();
  addTagScopeMutation(tagScopeMutations, oldSolve, "remove");
  addTagScopeMutation(tagScopeMutations, newSolve, "add");
  return tagScopeMutations;
}

function queueTagStatsInvalidationInBackground(label, userID, tagScopeMutations) {
  const scopes = Array.from(tagScopeMutations?.values?.() || []);
  if (!userID || scopes.length === 0) return false;

  runInBackground(`tagStats:${label}`, () => markTagStatsScopesDirty(userID, tagScopeMutations));
  return true;
}

async function applySolveMutationStats({ userID, oldSolve = null, newSolve = null }) {
  if (oldSolve && newSolve) {
    const sameScope =
      normalizeEvent(oldSolve.Event) === normalizeEvent(newSolve.Event) &&
      normalizeSessionID(oldSolve.SessionID) === normalizeSessionID(newSolve.SessionID);
    const samePenalty =
      normalizePenalty(oldSolve.Penalty) === normalizePenalty(newSolve.Penalty);
    const sameFinal = getFinalTimeMs(oldSolve) === getFinalTimeMs(newSolve);
    const tagFingerprint = (solve) =>
      getSolveTagPairsFromItem(solve)
        .map((pair) => `${String(pair?.key || "").trim()}|${String(pair?.value || "").trim()}`)
        .sort((a, b) => a.localeCompare(b))
        .join("||");
    const sameTags = tagFingerprint(oldSolve) === tagFingerprint(newSolve);
    if (sameScope && samePenalty && sameFinal && sameTags) return;
  }

  const plan = new Map();

  const addScopeMutation = ({ scope, event, sessionID = null, removeSolve = null, addSolve = null }) => {
    if (!event) return;
    const key = scope === "session" ? `S|${event}|${sessionID}` : `E|${event}`;
    const prev = plan.get(key) || {
      scope,
      event,
      sessionID,
      removeSolve: null,
      addSolve: null,
    };
    if (removeSolve) prev.removeSolve = removeSolve;
    if (addSolve) prev.addSolve = addSolve;
    plan.set(key, prev);
  };

  if (oldSolve) {
    addScopeMutation({
      scope: "session",
      event: oldSolve.Event,
      sessionID: oldSolve.SessionID,
      removeSolve: oldSolve,
    });
    addScopeMutation({ scope: "event", event: oldSolve.Event, removeSolve: oldSolve });
  }

  if (newSolve) {
    addScopeMutation({
      scope: "session",
      event: newSolve.Event,
      sessionID: newSolve.SessionID,
      addSolve: newSolve,
    });
    addScopeMutation({ scope: "event", event: newSolve.Event, addSolve: newSolve });
  }

  const jobs = [];
  for (const entry of plan.values()) {
    jobs.push(
      applyIncrementalStatsForScope({
        userID,
        event: entry.event,
        sessionID: entry.scope === "session" ? entry.sessionID : null,
        removeSolve: entry.removeSolve,
        addSolve: entry.addSolve,
      })
    );
  }

  await Promise.all(jobs);
}

function runInBackground(label, fn) {
  setImmediate(async () => {
    const started = Date.now();
    try {
      await runWithDbMetrics(`background:${label}`, {}, fn);
      console.log(`${label} completed in ${Date.now() - started}ms`);
    } catch (err) {
      console.error(`${label} failed:`, err);
    }
  });
}

const runningImportFinalizations = new Set();

// ---------- Background imports ----------
// The browser uploads every chunk into a staging area (quick: staged chunks sit under their own
// key, not the user's, so the user's write limit doesn't apply), queues the job and is free to go.
// A worker in this process then writes the solves at a pace that leaves room for the user's own
// saves, and finalizes. A lease on the job keeps two processes (a deploy overlap) off one job, and
// IMPORTQUEUE lists unfinished jobs so a restart picks them up again.
const IMPORT_BG_ITEMS_PER_SEC = Math.max(25, Number(process.env.PTS_IMPORT_BG_ITEMS_PER_SEC || 700));
const IMPORT_STAGE_MAX_BYTES = 350 * 1024;
const IMPORT_WORKER_LEASE_MS = 3 * 60 * 1000;
const IMPORT_STAGING_ABANDONED_MS = 24 * 60 * 60 * 1000;
const IMPORT_WORKER_MAX_FAILURES = 15;
const IMPORT_QUEUE_PK = "IMPORTQUEUE";
const IMPORT_CATCH_UP_QUIET_MS = Math.max(1000, Number(process.env.PTS_IMPORT_CATCH_UP_QUIET_MS || 60000));
const IMPORT_WORKER_ID = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString("hex")}`;
const runningImportWorkers = new Set();
const importWriteLimiters = new Map();
const liveSolveTrackers = new Map();
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

function importStagePK(userID, jobID) {
  return `IMPORTSTAGE#${userID}#${jobID}`;
}

function importStageSK(index, part) {
  return `CHUNK#${String(index).padStart(6, "0")}#${String(part).padStart(2, "0")}`;
}

function importQueueKey(userID, jobID) {
  return { PK: IMPORT_QUEUE_PK, SK: `${userID}#${jobID}` };
}

// Items per second for one user's import writes. On real DynamoDB one user's partition takes
// about 1,000 writes/s, so the default leaves roughly 30% for their own saves.
function getImportWriteLimiter(userID) {
  let limiter = importWriteLimiters.get(userID);
  if (!limiter) {
    limiter = { tokens: IMPORT_BG_ITEMS_PER_SEC, last: Date.now(), holdUntil: 0 };
    importWriteLimiters.set(userID, limiter);
  }
  return limiter;
}

async function takeImportWriteTokens(userID, count) {
  const limiter = getImportWriteLimiter(userID);
  const need = Math.min(count, IMPORT_BG_ITEMS_PER_SEC);
  for (;;) {
    const now = Date.now();
    if (now < limiter.holdUntil) {
      await sleepMs(limiter.holdUntil - now);
      continue;
    }
    limiter.tokens = Math.min(
      IMPORT_BG_ITEMS_PER_SEC,
      limiter.tokens + ((now - limiter.last) / 1000) * IMPORT_BG_ITEMS_PER_SEC
    );
    limiter.last = now;
    if (limiter.tokens >= need) {
      limiter.tokens -= need;
      return;
    }
    await sleepMs(Math.ceil(((need - limiter.tokens) / IMPORT_BG_ITEMS_PER_SEC) * 1000));
  }
}

// Called for every solve change made through a request (see publishSolveSync).
function noteLiveSolveWrite(userID, { scopes = [], items = [], allScopes = false } = {}) {
  const id = String(userID || "").trim();
  if (!id) return;
  // A save gets the partition to itself for a moment instead of queueing behind import writes.
  const limiter = importWriteLimiters.get(id);
  if (limiter) limiter.holdUntil = Date.now() + 750;

  const tracker = liveSolveTrackers.get(id);
  if (!tracker) return;
  tracker.lastAt = Date.now();
  if (allScopes) tracker.all = true;
  for (const item of Array.isArray(items) ? items : []) {
    const event = normalizeEvent(item?.Event);
    if (!event) continue;
    tracker.scopes.set(`${event}|${normalizeSessionID(item?.SessionID)}`, {
      event,
      sessionID: normalizeSessionID(item?.SessionID),
    });
    if (item?.CreatedAt) tracker.dated.push({ event, createdAt: String(item.CreatedAt) });
    else tracker.undatedEvents.add(event);
  }
  for (const scope of Array.isArray(scopes) ? scopes : []) {
    const event = normalizeEvent(scope?.event || scope?.Event);
    if (!event) continue;
    const sessionID = normalizeSessionID(scope?.sessionID || scope?.SessionID);
    tracker.scopes.set(`${event}|${sessionID}`, { event, sessionID });
    // A scope without its solves (a delete, a move) could touch any day.
    tracker.undatedEvents.add(event);
  }
}

function emptyLiveSolveTracker(refs = 1) {
  return { refs, lastAt: 0, all: false, scopes: new Map(), dated: [], undatedEvents: new Set() };
}

function beginLiveSolveTracking(userID) {
  const existing = liveSolveTrackers.get(userID);
  if (existing) {
    existing.refs += 1;
    return existing;
  }
  const tracker = emptyLiveSolveTracker();
  liveSolveTrackers.set(userID, tracker);
  return tracker;
}

function endLiveSolveTracking(userID, tracker) {
  if (!tracker) return;
  tracker.refs -= 1;
  if (tracker.refs <= 0 && liveSolveTrackers.get(userID) === tracker) liveSolveTrackers.delete(userID);
}

// Redoes the stats a finalize may have overwritten for solves changed while it ran, again while more
// arrive. Resolves to whether it caught up: over a long history one round takes minutes, so someone
// who keeps timing stays ahead of it.
async function catchUpLiveSolveWrites(userID, tracker, rounds = 3) {
  if (!tracker) return true;
  for (let round = 0; round < rounds; round += 1) {
    const snap = {
      all: tracker.all,
      scopes: Array.from(tracker.scopes.values()),
      dated: tracker.dated,
      undatedEvents: tracker.undatedEvents,
    };
    if (!snap.all && !snap.scopes.length && !snap.dated.length && !snap.undatedEvents.size) return true;
    Object.assign(tracker, { all: false, scopes: new Map(), dated: [], undatedEvents: new Set() });

    if (snap.all) {
      for (const event of await listUserEvents(userID)) {
        await recomputeEventStats(ddb, TABLE, userID, event);
        await recomputeAllDayBucketsForEvent(userID, event);
      }
      continue;
    }

    const events = new Set([...snap.scopes.map((s) => s.event), ...snap.undatedEvents]);
    for (const scope of snap.scopes) {
      await recomputeSessionStats(ddb, TABLE, userID, scope.event, scope.sessionID);
    }
    for (const event of events) await recomputeEventStats(ddb, TABLE, userID, event);
    for (const event of snap.undatedEvents) await recomputeAllDayBucketsForEvent(userID, event);

    const timeZone = await getUserDayBucketTimeZone(userID);
    const days = new Map();
    for (const { event, createdAt } of snap.dated) {
      if (snap.undatedEvents.has(event)) continue;
      const dayKey = getDayKey(createdAt, { timeZone });
      if (dayKey) days.set(`${event}|${dayKey}`, { event, dayKey });
    }
    for (const { event, dayKey } of days.values()) {
      await recomputeEventDayBucket(userID, event, dayKey);
      await recomputeEventDayBucket(userID, event, dayKey, { mainOnly: true });
    }
    await recomputeAllEventsDayBuckets(userID, new Set(Array.from(days.values()).map((d) => d.dayKey)), { timeZone });
  }
  return !tracker.all && !tracker.scopes.size && !tracker.undatedEvents.size;
}

// The rest of the catching up, once the user has put the cube down for a minute.
function catchUpLiveSolveWritesWhenQuiet(userID) {
  const tracker = beginLiveSolveTracking(userID);
  runInBackground(`import-catch-up:${userID}`, async () => {
    try {
      let caughtUp = false;
      while (!caughtUp) {
        const quietFor = Date.now() - tracker.lastAt;
        if (quietFor < IMPORT_CATCH_UP_QUIET_MS) await sleepMs(IMPORT_CATCH_UP_QUIET_MS - quietFor);
        else caughtUp = await catchUpLiveSolveWrites(userID, tracker, 1);
      }
      publishSolveSync(null, userID, { op: "bulk", allScopes: true });
    } finally {
      endLiveSolveTracking(userID, tracker);
    }
  });
}

// Compresses a chunk for staging, halving it until each part fits a DynamoDB item.
function splitImportChunkForStaging(solves) {
  const parts = [];
  const pending = [solves];
  while (pending.length) {
    const group = pending.shift();
    const data = zlib.gzipSync(Buffer.from(JSON.stringify(group), "utf8"));
    if (data.length <= IMPORT_STAGE_MAX_BYTES) {
      parts.push({ data, count: group.length });
      continue;
    }
    if (group.length <= 1) {
      const err = new Error("A solve in this import is too large to store (its note or scramble is too long)");
      err.statusCode = 413;
      throw err;
    }
    const mid = Math.ceil(group.length / 2);
    pending.unshift(group.slice(0, mid), group.slice(mid));
  }
  return parts;
}

async function listImportStageKeys(userID, jobID) {
  const out = [];
  let cursor;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: { ":pk": importStagePK(userID, jobID) },
        ProjectionExpression: "PK, SK, SolveCount",
        ExclusiveStartKey: cursor,
      })
    );
    out.push(...(page.Items || []));
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return out;
}

async function deleteImportStaging(userID, jobID) {
  const keys = await listImportStageKeys(userID, jobID);
  if (keys.length) await deleteItemsByKey(keys.map(({ PK, SK }) => ({ PK, SK })));
}

async function removeFromImportQueue(userID, jobID) {
  await ddb.send(new DeleteCommand({ TableName: TABLE, Key: importQueueKey(userID, jobID) }));
}

// A lease held by a process on this machine that no longer exists (the API restarted) is free
// at once rather than when it runs out.
function isDeadLocalImportWorker(workerID) {
  const [host, pid] = String(workerID || "").split(":");
  if (host !== os.hostname() || !Number(pid) || Number(pid) === process.pid) return false;
  try {
    process.kill(Number(pid), 0);
    return false;
  } catch (err) {
    return err?.code === "ESRCH";
  }
}

async function claimImportLease(userID, jobID, holder = null) {
  const now = Date.now();
  const stale = holder && holder !== IMPORT_WORKER_ID && isDeadLocalImportWorker(holder);
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: buildImportJobSK(jobID) },
        UpdateExpression: "SET WorkerID = :me, WorkerLeaseUntil = :until",
        ConditionExpression:
          "attribute_exists(PK) AND (attribute_not_exists(WorkerLeaseUntil) OR WorkerLeaseUntil < :now OR WorkerID = :me" +
          (stale ? " OR WorkerID = :stale)" : ")"),
        ExpressionAttributeValues: {
          ":me": IMPORT_WORKER_ID,
          ":until": now + IMPORT_WORKER_LEASE_MS,
          ":now": now,
          ...(stale ? { ":stale": holder } : {}),
        },
      })
    );
    return true;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") return false;
    throw err;
  }
}

// Records one staged part as done. False when the job was canceled or another worker took over.
async function recordImportWorkerProgress(userID, jobID, { accepted, scanned, cursor, events, sessions, startedAt }) {
  const ts = nowIso();
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: buildImportJobSK(jobID) },
        UpdateExpression:
          "SET #s = :running, StageCursor = :cursor, AffectedEvents = :events, AffectedSessions = :sessions, " +
          "StartedAt = :startedAt, UpdatedAt = :ts, WorkerLeaseUntil = :until, WorkerFailures = :zero, #e = :null " +
          "ADD ProcessedSolves :accepted, ScannedSolves :scanned, ReceivedChunks :one",
        ConditionExpression: "#s <> :canceled AND WorkerID = :me",
        ExpressionAttributeNames: { "#s": "Status", "#e": "Error" },
        ExpressionAttributeValues: {
          ":running": "RUNNING",
          ":canceled": "CANCELED",
          ":cursor": cursor,
          ":events": Array.from(events).sort((a, b) => a.localeCompare(b)),
          ":sessions": Array.from(sessions).sort((a, b) => a.localeCompare(b)),
          ":startedAt": startedAt,
          ":ts": ts,
          ":until": Date.now() + IMPORT_WORKER_LEASE_MS,
          ":zero": 0,
          ":null": null,
          ":accepted": accepted,
          ":scanned": scanned,
          ":one": 1,
          ":me": IMPORT_WORKER_ID,
        },
      })
    );
    return true;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") return false;
    throw err;
  }
}

async function failImportJob(userID, jobID, message) {
  const job = await getImportJobItem(userID, jobID);
  if (job) {
    await putImportJobItem({ ...job, Status: "FAILED", Error: message, FailedAt: nowIso(), UpdatedAt: nowIso() });
  }
  await deleteImportStaging(userID, jobID);
  await removeFromImportQueue(userID, jobID);
  publishSolveSync(null, userID, { op: "bulk", allScopes: true });
}

async function runImportWorker(userID, jobID) {
  let job = await getImportJobItem(userID, jobID);
  if (!job) return removeFromImportQueue(userID, jobID);

  let status = normalizeImportJobStatus(job.Status);
  if (status === "PENDING") {
    // Still uploading. Staging nobody finished within a day is dropped.
    if (Date.now() - Date.parse(job.CreatedAt || 0) > IMPORT_STAGING_ABANDONED_MS) {
      await putImportJobItem({ ...job, Status: "CANCELED", Error: "Upload was not finished", UpdatedAt: nowIso() });
      await deleteImportStaging(userID, jobID);
      await removeFromImportQueue(userID, jobID);
    }
    return;
  }
  if (status === "COMPLETED" || status === "FAILED") {
    await deleteImportStaging(userID, jobID);
    return removeFromImportQueue(userID, jobID);
  }
  if (!(await claimImportLease(userID, jobID, job.WorkerID))) return;
  const renewLease = setInterval(() => {
    ddb
      .send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { PK: `USER#${userID}`, SK: buildImportJobSK(jobID) },
          UpdateExpression: "SET WorkerLeaseUntil = :until",
          ConditionExpression: "WorkerID = :me",
          ExpressionAttributeValues: { ":until": Date.now() + IMPORT_WORKER_LEASE_MS, ":me": IMPORT_WORKER_ID },
        })
      )
      .catch(() => {});
  }, 60 * 1000);
  try {
    await runClaimedImportWorker(userID, jobID, job, status);
  } finally {
    clearInterval(renewLease);
  }
}

async function runClaimedImportWorker(userID, jobID, job, status) {
  if (status === "CANCELED") {
    // Whatever landed before the cancel still needs its stats.
    if ((job.AffectedSessions || []).length) await finalizeImportJob(userID, jobID, { keepCanceled: true });
    await deleteImportStaging(userID, jobID);
    return removeFromImportQueue(userID, jobID);
  }

  let phase = status === "FINALIZING" ? "finalize" : "write";
  try {
    if (status !== "FINALIZING") {
      const events = new Set(job.AffectedEvents || []);
      const sessions = new Set(job.AffectedSessions || []);
      const startedAt = job.StartedAt || nowIso();
      const beforeBatch = (count) => takeImportWriteTokens(userID, count);
      let cursor = job.StageCursor || null;

      for (;;) {
        const page = await ddb.send(
          new QueryCommand({
            TableName: TABLE,
            KeyConditionExpression: cursor ? "PK = :pk AND SK > :cursor" : "PK = :pk",
            ExpressionAttributeValues: { ":pk": importStagePK(userID, jobID), ...(cursor ? { ":cursor": cursor } : {}) },
            Limit: 4,
          })
        );
        const staged = page.Items || [];
        if (!staged.length) break;

        for (const part of staged) {
          const solves = JSON.parse(zlib.gunzipSync(Buffer.from(part.Data)).toString("utf8"));
          const result = await writeImportSolves(
            userID,
            { AffectedEvents: Array.from(events), AffectedSessions: Array.from(sessions) },
            solves,
            { beforeBatch }
          );
          for (const event of result.eventSet) events.add(event);
          for (const scope of result.sessionScopeKeys) sessions.add(scope);
          cursor = part.SK;
          const ok = await recordImportWorkerProgress(userID, jobID, {
            accepted: result.accepted,
            scanned: solves.length,
            cursor,
            events,
            sessions,
            startedAt,
          });
          if (!ok) {
            // Canceled (picked up again just below) or taken over by another process. This part
            // was written either way, so it still counts.
            await ddb.send(
              new UpdateCommand({
                TableName: TABLE,
                Key: { PK: `USER#${userID}`, SK: buildImportJobSK(jobID) },
                UpdateExpression: "ADD ProcessedSolves :accepted, ScannedSolves :scanned",
                ExpressionAttributeValues: { ":accepted": result.accepted, ":scanned": solves.length },
              })
            );
            const latest = await getImportJobItem(userID, jobID);
            if (normalizeImportJobStatus(latest?.Status) === "CANCELED" && latest?.WorkerID === IMPORT_WORKER_ID) {
              await finalizeImportJob(userID, jobID, { keepCanceled: true });
              await deleteImportStaging(userID, jobID);
              await removeFromImportQueue(userID, jobID);
            }
            return;
          }
          await deleteItemsByKey([{ PK: part.PK, SK: part.SK }]);
        }
      }
    }

    phase = "finalize";
    await finalizeImportJob(userID, jobID);
    await deleteImportStaging(userID, jobID);
    await removeFromImportQueue(userID, jobID);
  } catch (err) {
    if (Number(err?.statusCode) === 403 || Number(err?.statusCode) === 413) {
      // Over the import allowance (or a solve too big to store): keep what landed, with stats.
      try {
        await finalizeImportJob(userID, jobID);
      } catch (_) {}
      return failImportJob(userID, jobID, err.message);
    }
    const latest = await getImportJobItem(userID, jobID);
    const failures = Number(latest?.WorkerFailures || 0) + 1;
    if (failures >= IMPORT_WORKER_MAX_FAILURES) {
      return failImportJob(userID, jobID, `Import stopped: ${err?.message || "server error"}`);
    }
    // finalizeImportJob marks the job FAILED on an error; in the background it gets another go.
    if (latest) {
      await putImportJobItem({
        ...latest,
        ...(phase === "finalize" ? { Status: "FINALIZING", Error: null } : {}),
        WorkerFailures: failures,
        UpdatedAt: nowIso(),
      });
    }
    console.error(`import-worker:${jobID} attempt ${failures} failed, retrying:`, err?.message || err);
    // After this worker has returned, so the start isn't skipped as already running.
    setTimeout(() => startImportWorker(userID, jobID), Math.min(5 * 60 * 1000, 15000 * failures)).unref?.();
  }
}

function startImportWorker(userID, jobID, delayMs = 0) {
  const key = `${userID}|${jobID}`;
  if (runningImportWorkers.has(key)) return;
  runningImportWorkers.add(key);
  setTimeout(() => {
    runInBackground(`import-worker:${jobID}`, async () => {
      try {
        await runImportWorker(userID, jobID);
      } finally {
        runningImportWorkers.delete(key);
      }
    });
  }, delayMs);
}

// On start-up and every few minutes: restart queued jobs whose worker is gone.
async function resumeQueuedImports() {
  if (!USE_PK_SK) return;
  try {
    let cursor;
    do {
      const page = await ddb.send(
        new QueryCommand({
          TableName: TABLE,
          KeyConditionExpression: "PK = :pk",
          ExpressionAttributeValues: { ":pk": IMPORT_QUEUE_PK },
          ExclusiveStartKey: cursor,
        })
      );
      for (const entry of page.Items || []) {
        if (entry.UserID && entry.JobID) startImportWorker(entry.UserID, entry.JobID);
      }
      cursor = page.LastEvaluatedKey;
    } while (cursor);
  } catch (err) {
    console.error("resumeQueuedImports failed:", err?.message || err);
  }
}

// `keepCanceled` recomputes stats for whatever a canceled import already wrote and leaves the job
// CANCELED; otherwise a cancel seen part way stops here.
async function finalizeImportJob(userID, jobID, { keepCanceled = false } = {}) {
  const current = await getImportJobItem(userID, jobID);
  if (!current) throw new Error("Import job not found");

  const affectedSessions = Array.isArray(current.AffectedSessions) ? current.AffectedSessions : [];
  const affectedEvents = Array.isArray(current.AffectedEvents) ? current.AffectedEvents : [];

  const recomputeState = {
    sessionsCompleted: 0,
    totalSessions: affectedSessions.length,
    eventsCompleted: 0,
    totalEvents: affectedEvents.length,
  };

  const started = {
    ...current,
    Status: keepCanceled ? "CANCELED" : "FINALIZING",
    Error: null,
    FinalizedAt: nowIso(),
    UpdatedAt: nowIso(),
    Recompute: recomputeState,
  };
  await putImportJobItem(started);

  // Solves the user saves or edits meanwhile update stats themselves, but a recompute that read
  // past them and writes after would undo that, so they are noted and redone at the end.
  const liveWrites = beginLiveSolveTracking(userID);
  try {
    for (const rawScope of affectedSessions) {
      const latest = await getImportJobItem(userID, jobID);
      if (!keepCanceled && normalizeImportJobStatus(latest?.Status) === "CANCELED") return;
      const scope = parseImportSessionScopeKey(rawScope);
      if (!scope) continue;
      await recomputeSessionStats(ddb, TABLE, userID, scope.event, scope.sessionID);
      recomputeState.sessionsCompleted += 1;
      await putImportJobItem({
        ...(await getImportJobItem(userID, jobID)),
        Recompute: { ...recomputeState },
        UpdatedAt: nowIso(),
      });
    }

    const importDaysAffected = new Set();
    for (const event of affectedEvents) {
      const latest = await getImportJobItem(userID, jobID);
      if (!keepCanceled && normalizeImportJobStatus(latest?.Status) === "CANCELED") return;
      const ev = normalizeEvent(event);
      if (!ev) continue;
      await recomputeEventStats(ddb, TABLE, userID, ev);
      const { daysAffected } = await recomputeAllDayBucketsForEvent(userID, ev, { allEvents: false });
      for (const dayKey of daysAffected) importDaysAffected.add(dayKey);
      recomputeState.eventsCompleted += 1;
      await putImportJobItem({
        ...(await getImportJobItem(userID, jobID)),
        Recompute: { ...recomputeState },
        UpdatedAt: nowIso(),
      });
    }

    await recomputeAllEventsDayBuckets(userID, importDaysAffected);
    if (!(await catchUpLiveSolveWrites(userID, liveWrites))) catchUpLiveSolveWritesWhenQuiet(userID);

    const finished = await getImportJobItem(userID, jobID);
    await putImportJobItem({
      ...(finished || started),
      Status: keepCanceled ? "CANCELED" : "COMPLETED",
      Error: null,
      CompletedAt: nowIso(),
      UpdatedAt: nowIso(),
      Recompute: { ...recomputeState },
    });
    // Background job: no request, so every open device (the importer included) refreshes.
    publishSolveSync(null, userID, { op: "bulk", allScopes: true });
    publishSessionsSync(null, userID, { reason: "import" });
  } catch (err) {
    const failed = await getImportJobItem(userID, jobID);
    await putImportJobItem({
      ...(failed || started),
      Status: "FAILED",
      Error: err?.message || "Import finalize failed",
      FailedAt: nowIso(),
      UpdatedAt: nowIso(),
      Recompute: { ...recomputeState },
    });
    throw err;
  } finally {
    endLiveSolveTracking(userID, liveWrites);
  }
}

async function batchGetItems(keys, { projection = null, names = null, concurrency = 1 } = {}) {
  if (!Array.isArray(keys) || keys.length === 0) return [];

  const out = [];
  const chunks = [];
  for (let i = 0; i < keys.length; i += 100) {
    chunks.push(keys.slice(i, i + 100));
  }

  await mapWithConcurrency(chunks, concurrency, async (chunk) => {
    let requestKeys = chunk;

    let attempt = 0;
    while (requestKeys.length > 0) {
      let res;
      try {
        res = await ddb.send(
          new BatchGetCommand({
            RequestItems: {
              [TABLE]: {
                Keys: requestKeys,
                ...(projection ? { ProjectionExpression: projection } : {}),
                ...(names ? { ExpressionAttributeNames: names } : {}),
              },
            },
          })
        );
      } catch (err) {
        if (!isDynamoThrottleError(err) || attempt >= 12) throw err;
        attempt += 1;
        await new Promise((r) => setTimeout(r, Math.round(Math.min(8000, 80 * 2 ** attempt) * (0.5 + Math.random() * 0.5))));
        continue;
      }

      const got = res?.Responses?.[TABLE] || [];
      out.push(...got);

      const unprocessed = res?.UnprocessedKeys?.[TABLE]?.Keys || [];
      requestKeys = unprocessed;

      if (requestKeys.length > 0) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  });

  return out;
}

const DYNAMO_THROTTLE_ERRORS = new Set([
  "ThrottlingException",
  "ProvisionedThroughputExceededException",
  "RequestLimitExceeded",
]);
function isDynamoThrottleError(err) {
  return DYNAMO_THROTTLE_ERRORS.has(String(err?.name || err?.Code || "")) || Boolean(err?.$retryable?.throttling);
}

// Batches run one after another unless `concurrency` says otherwise; callers that rely on one
// batch landing before the next (deletes before puts of the same key) keep the default.
// A hot partition (one user's import) answers with UnprocessedItems rather than an error, so
// those are retried with jittered backoff for up to about a minute before giving up.
async function batchWriteRequestsWithRetry(requests, { concurrency = 1, stats = null, beforeBatch = null } = {}) {
  if (!Array.isArray(requests) || requests.length === 0) return 0;

  const chunks = [];
  for (let i = 0; i < requests.length; i += 25) {
    chunks.push(requests.slice(i, i + 25));
  }

  let wrote = 0;

  await mapWithConcurrency(chunks, concurrency, async (chunk) => {
    let unprocessed = chunk;
    let attempt = 0;

    while (unprocessed.length > 0) {
      if (beforeBatch) await beforeBatch(unprocessed.length);
      let out;
      try {
        out = await ddb.send(
          new BatchWriteCommand({
            RequestItems: {
              [TABLE]: unprocessed,
            },
          })
        );
      } catch (err) {
        // A hot key can also be refused outright (after the SDK's own retries); that is the
        // same back-pressure as UnprocessedItems, so it waits its turn the same way.
        if (!isDynamoThrottleError(err)) throw err;
        out = { UnprocessedItems: { [TABLE]: unprocessed } };
      }

      const next = out?.UnprocessedItems?.[TABLE] || [];
      wrote += unprocessed.length - next.length;
      unprocessed = next;

      if (!unprocessed.length) break;

      if (stats) {
        stats.retries += 1;
        stats.unprocessedItems += unprocessed.length;
      }
      attempt += 1;
      if (attempt > 12) {
        throw new Error(`batch write exceeded retries; unprocessed=${unprocessed.length}`);
      }

      const delay = Math.min(8000, 80 * Math.pow(2, attempt)) * (0.5 + Math.random() * 0.5);
      await new Promise((r) => setTimeout(r, Math.round(delay)));
    }
  });

  return wrote;
}

async function deleteItemsByKey(keys) {
  const unique = new Map();

  for (const key of keys || []) {
    const pk = String(key?.PK || "").trim();
    const sk = String(key?.SK || "").trim();
    if (!pk || !sk) continue;
    unique.set(`${pk}|${sk}`, { PK: pk, SK: sk });
  }

  const requests = Array.from(unique.values()).map((key) => ({
    DeleteRequest: {
      Key: key,
    },
  }));

  return batchWriteRequestsWithRetry(requests);
}

// Removes every per-event item (sessions, stats, ranks, day buckets, dirty
// markers, the CUSTOMEVENT record) for a whole-event delete. Solves and their
// SOLVETAG rows are deleted by the caller first.
async function deleteEventScopedItems(userID, event) {
  const ev = normalizeEvent(event);
  if (!userID || !ev) return 0;

  const prefixDeletes = [
    `SESSION#${ev}#`,
    `SESSIONSTATS#${ev}#`,
    `TAGSTATS#${ev}#`,
    `TAGSTATSDIRTY#${ev}#`,
    `SINGLERANK#EVENT#${ev}#`,
    `SINGLERANK#SESSION#${ev}#`,
    `DAYBUCKET#EVENT#${ev}#`,
    `DAYBUCKETDIRTY#EVENT#${ev}#`,
    `TOPTIMES#EVENT#${ev}#`,
    `TOPTIMES#SESSION#${ev}#`,
  ];

  const prefixItems = await Promise.all(
    prefixDeletes.map((prefix) => queryUserItemsByPrefix(userID, prefix))
  );

  const keys = [
    // Exact keys: a prefix here would also catch e.g. EVENTSTATS#ROUX2.
    { PK: `USER#${userID}`, SK: `EVENTSTATS#${ev}` },
    { PK: `USER#${userID}`, SK: `CUSTOMEVENT#${ev}` },
    ...prefixItems.flat().map((item) => ({ PK: item?.PK, SK: item?.SK })),
  ];
  await deleteItemsByKey(keys);
  return keys.length;
}

async function getCustomEventItem(userID, event) {
  const ev = normalizeEvent(event);
  if (!userID || !ev) return null;

  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userID}`, SK: `CUSTOMEVENT#${ev}` },
      ConsistentRead: true,
    })
  );

  return out.Item || null;
}

function buildEmptySessionStatsItem(userID, event, sessionID) {
  const ev = normalizeEvent(event);
  const sid = normalizeSessionID(sessionID);
  const base = buildStatsFromSolves([]);

  return {
    PK: `USER#${userID}`,
    SK: `SESSIONSTATS#${ev}#${sid}`,
    ItemType: "SESSIONSTATS",
    Event: ev,
    SessionID: sid,
    UpdatedAt: nowIso(),
    stale: false,
    ...base,
  };
}

async function ensureSessionStatsExists(userID, event, sessionID) {
  const ev = normalizeEvent(event);
  const sid = normalizeSessionID(sessionID);

  const existing = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: {
        PK: `USER#${userID}`,
        SK: `SESSIONSTATS#${ev}#${sid}`,
      },
    })
  );

  if (existing?.Item) return existing.Item;

  const item = buildEmptySessionStatsItem(userID, ev, sid);
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

function normalizeConversationType(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (raw === "GROUP") return "GROUP";
  return "DM";
}

function normalizeMemberIDs(memberIDs) {
  return Array.from(
    new Set(
      (Array.isArray(memberIDs) ? memberIDs : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean)
    )
  );
}

function parseLegacyDmConversationID(conversationID) {
  const raw = String(conversationID || "").trim();
  const parts = raw.split("#").map((part) => String(part || "").trim()).filter(Boolean);
  if (parts.length !== 2) return null;

  const sorted = [...parts].sort();
  if (sorted.join("#") !== raw) return null;
  return sorted;
}

function buildConversationMetaItem({
  conversationID,
  conversationType,
  memberIDs,
  name = "",
  createdBy = "",
  createdAt,
}) {
  const ts = String(createdAt || nowIso());
  const type = normalizeConversationType(conversationType);
  const members = normalizeMemberIDs(memberIDs);
  const item = {
    PK: `CONVO#${conversationID}`,
    SK: "META",
    ItemType: "CONVERSATION",
    ConversationID: conversationID,
    ConversationType: type,
    Name: String(name || "").trim(),
    CreatedBy: String(createdBy || members[0] || "").trim() || null,
    MemberCount: members.length,
    CreatedAt: ts,
    UpdatedAt: ts,
    LastMessageAt: null,
    LastMessagePreview: "",
    // The one copy of the conversation's shared-session stats. Member rows
    // (USER#/CONVO#) don't carry it; GET /api/conversations reads it from here.
    SharedStats: createEmptySharedStats(),
  };

  if (type === "DM") {
    item.DMKey = [...members].sort().join("#");
  }

  return item;
}

function buildConversationMemberItems(conversationID, memberIDs, conversationType, createdAt) {
  const ts = String(createdAt || nowIso());
  const type = normalizeConversationType(conversationType);
  return normalizeMemberIDs(memberIDs).map((userID) => ({
    PK: `CONVO#${conversationID}`,
    SK: `MEMBER#${userID}`,
    ItemType: "CONVOMEMBER",
    ConversationID: conversationID,
    ConversationType: type,
    UserID: userID,
    Role: type === "GROUP" ? "MEMBER" : "PARTICIPANT",
    JoinedAt: ts,
    CreatedAt: ts,
    UpdatedAt: ts,
  }));
}

function buildUserConversationItems({
  conversationID,
  conversationType,
  memberIDs,
  name = "",
  createdAt,
}) {
  const ts = String(createdAt || nowIso());
  const type = normalizeConversationType(conversationType);
  const members = normalizeMemberIDs(memberIDs);

  return members.map((userID) => {
    const otherMemberIDs = members.filter((id) => id !== userID);
    const displayName =
      type === "DM" ? otherMemberIDs[0] || userID : String(name || "").trim() || conversationID;

    return {
      PK: `USER#${userID}`,
      SK: `CONVO#${conversationID}`,
      ItemType: "USERCONVO",
      ConversationID: conversationID,
      ConversationType: type,
      Name: String(name || "").trim(),
      DisplayName: displayName,
      OtherUserID: type === "DM" ? otherMemberIDs[0] || null : null,
      MemberIDs: members,
      CreatedAt: ts,
      UpdatedAt: ts,
      LastMessageAt: null,
      LastMessagePreview: "",
    };
  });
}

function createEmptySharedStats() {
  return {
    TotalSolves: 0,
    TotalWins: 0,
    TotalSessions: 0,
    LastSharedAt: null,
    ByEvent: {},
    ByUser: {},
  };
}

function normalizeSharedPayload(text) {
  if (!String(text || "").startsWith("[sharedAoN]")) return null;
  try {
    const parsed = JSON.parse(String(text).slice("[sharedAoN]".length));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseSharedUpdateMessage(text) {
  if (!String(text || "").startsWith("[sharedUpdate]")) return null;
  const raw = String(text).slice("[sharedUpdate]".length);
  const [sharedID, solveIndexRaw, timeRaw, senderID] = raw.split("|");
  const solveIndex = Number(solveIndexRaw);
  const time = Number(timeRaw);
  if (!sharedID || !senderID || !Number.isFinite(solveIndex) || !Number.isFinite(time)) return null;
  return {
    sharedID,
    solveIndex,
    time,
    senderID,
  };
}

function parseSharedExtendMessage(text) {
  if (!String(text || "").startsWith("[sharedExtend]")) return null;
  try {
    const parsed = JSON.parse(String(text).slice("[sharedExtend]".length));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function getSharedRunKey(sharedID) {
  return sharedRunKey(sharedID);
}

async function getSharedRun(conversationID, sharedID) {
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: {
        PK: `CONVO#${conversationID}`,
        SK: getSharedRunKey(sharedID),
      },
      ConsistentRead: true,
    })
  );
  return out.Item || null;
}

function buildSharedRunItem({
  conversationID,
  sharedID,
  payload,
  participantIDs = [],
  createdAt,
}) {
  const ts = String(createdAt || nowIso());
  const creatorEvents = Array.isArray(payload?.creatorEvents) ? payload.creatorEvents : [];
  const opponentEvents = Array.isArray(payload?.opponentEvents) ? payload.opponentEvents : [];
  const creatorScrambles = Array.isArray(payload?.creatorScrambles) ? payload.creatorScrambles : [];
  const opponentScrambles = Array.isArray(payload?.opponentScrambles) ? payload.opponentScrambles : [];

  return {
    PK: `CONVO#${conversationID}`,
    SK: getSharedRunKey(sharedID),
    ItemType: "SHAREDRUN",
    ConversationID: conversationID,
    SharedID: sharedID,
    SharedType: String(payload?.mode || payload?.type || "average").trim() || "average",
    TargetWins: Number(payload?.targetWins || 0) || null,
    BatchSize: Number(payload?.batchSize || 0) || null,
    Count: Math.max(
      Number(payload?.count || 0),
      creatorEvents.length,
      opponentEvents.length,
      creatorScrambles.length,
      opponentScrambles.length
    ),
    CreatorID: String(payload?.creatorID || "").trim() || null,
    CreatorEvent: String(payload?.creatorEvent || payload?.event || "").trim() || null,
    OpponentEvent: String(payload?.opponentEvent || payload?.event || "").trim() || null,
    CreatorEvents: creatorEvents,
    OpponentEvents: opponentEvents,
    CreatorScrambles: creatorScrambles,
    OpponentScrambles: opponentScrambles,
    ParticipantIDs: normalizeMemberIDs(participantIDs),
    // Results live in their own items (see server/lib/sharedMessages.js).
    Format: SHARED_RUN_FORMAT,
    CreatedAt: ts,
    UpdatedAt: ts,
  };
}

function getSharedRoundEvent(runItem, participantID, solveIndex) {
  const idx = Number(solveIndex);
  if (!Number.isFinite(idx) || idx < 0) return null;

  if (participantID && participantID === runItem?.CreatorID) {
    return (
      runItem?.CreatorEvents?.[idx] ||
      runItem?.CreatorEvent ||
      runItem?.OpponentEvent ||
      null
    );
  }

  if (participantID && runItem?.ParticipantIDs?.includes(participantID)) {
    return (
      runItem?.OpponentEvents?.[idx] ||
      runItem?.OpponentEvent ||
      runItem?.CreatorEvent ||
      null
    );
  }

  return (
    runItem?.CreatorEvents?.[idx] ||
    runItem?.OpponentEvents?.[idx] ||
    runItem?.CreatorEvent ||
    runItem?.OpponentEvent ||
    null
  );
}

function sharedRoundEventKey(runItem, participantID, solveIndex) {
  return normalizeEvent(
    getSharedRoundEvent(runItem, participantID, solveIndex) ||
      runItem?.CreatorEvent ||
      runItem?.OpponentEvent ||
      "333"
  );
}

function sharedRunEventKeys(runItem) {
  return [
    ...new Set(
      [
        runItem?.CreatorEvent,
        runItem?.OpponentEvent,
        ...(Array.isArray(runItem?.CreatorEvents) ? runItem.CreatorEvents : []),
        ...(Array.isArray(runItem?.OpponentEvents) ? runItem.OpponentEvents : []),
      ]
        .filter(Boolean)
        .map((event) => normalizeEvent(event))
    ),
  ];
}

// Adds a stats delta to the conversation's SharedStats on META. Every number
// is changed with `path = if_not_exists(path, 0) + n`, so writers never need
// a lock and never overwrite each other. The first time a player or event
// shows up its maps don't exist yet; DynamoDB then rejects the write as a
// whole, we create the maps (without touching existing ones) and send it again.
async function applySharedStatsToConversation({
  conversationID,
  deltaStats,
  timestamp,
  ensureUserIDs = [],
  ensureEventKeys = [],
}) {
  if (isStatsDeltaEmpty(deltaStats)) return;
  const Key = { PK: `CONVO#${conversationID}`, SK: "META" };
  const userIDs = [
    ...new Set([
      ...ensureUserIDs,
      ...Object.keys(deltaStats?.ByUser || {}),
      ...Object.values(deltaStats?.ByEvent || {}).flatMap((ev) => Object.keys(ev?.ByUser || {})),
    ]),
  ];
  const eventKeys = [...new Set([...ensureEventKeys, ...Object.keys(deltaStats?.ByEvent || {})])];
  let ensured = false;

  const send = (params) =>
    retryOnThrottle(() =>
      ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key,
          ConditionExpression: "attribute_exists(PK)",
          ...params,
        })
      )
    );

  for (const params of buildStatsDeltaUpdates(deltaStats, { timestamp })) {
    try {
      await send(params);
    } catch (err) {
      if (!isInvalidDocumentPath(err) || ensured) throw err;
      ensured = true;
      for (const step of buildStatsEnsureSteps(userIDs, eventKeys)) {
        for (const ensureParams of step) await send(ensureParams);
      }
      await send(params);
    }
  }
}

// Moves a run stored the old way (every result in RoundResults on the run
// item) to cell + round items. Safe to run more than once and from several
// requests at once: every write is "create if absent", and those results were
// already counted in SharedStats, so nothing is added to the stats here.
async function migrateLegacySharedRun(conversationID, runItem) {
  if (Number(runItem?.Format) >= SHARED_RUN_FORMAT) return runItem;
  const sharedID = String(runItem?.SharedID || "").trim() ||
    String(runItem?.SK || "").slice("SHAREDRUN#".length);
  const PK = `CONVO#${conversationID}`;
  const roundResults =
    runItem?.RoundResults && typeof runItem.RoundResults === "object" ? runItem.RoundResults : {};
  const ts = nowIso();

  const putIfAbsent = async (Item) => {
    try {
      await ddb.send(
        new PutCommand({ TableName: TABLE, Item, ConditionExpression: "attribute_not_exists(SK)" })
      );
    } catch (err) {
      if (!isConditionalCheckFailed(err)) throw err;
    }
  };

  const writes = [];
  Object.entries(roundResults).forEach(([solveIndexRaw, row]) => {
    const solveIndex = Number(solveIndexRaw);
    if (!Number.isInteger(solveIndex) || solveIndex < 0) return;
    const round = {
      PK,
      SK: sharedRoundKey(sharedID, solveIndex),
      ItemType: "SHAREDROUND",
      SharedID: sharedID,
      SolveIndex: solveIndex,
      UpdatedAt: ts,
    };
    Object.entries(row || {}).forEach(([userID, result]) => {
      const time = Number(result?.time);
      if (!userID || !Number.isFinite(time)) return;
      round[roundTimeAttribute(userID)] = time;
      writes.push({
        PK,
        SK: sharedCellKey(sharedID, solveIndex, userID),
        ItemType: "SHAREDCELL",
        ConversationID: conversationID,
        SharedID: sharedID,
        SolveIndex: solveIndex,
        UserID: userID,
        Time: time,
        Event: normalizeEvent(result?.event || sharedRoundEventKey(runItem, userID, solveIndex)),
        UpdatedAt: String(result?.updatedAt || ts),
      });
    });
    writes.push(round);
  });

  for (let i = 0; i < writes.length; i += 25) {
    await Promise.all(writes.slice(i, i + 25).map(putIfAbsent));
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK, SK: sharedRunKey(sharedID) },
        UpdateExpression:
          "SET #format = :format, MigratedAt = :ts REMOVE RoundResults, Summary, SummaryRev, Rev",
        ConditionExpression: "attribute_exists(SK) AND (attribute_not_exists(#format) OR #format < :format)",
        ExpressionAttributeNames: { "#format": "Format" },
        ExpressionAttributeValues: { ":format": SHARED_RUN_FORMAT, ":ts": ts },
      })
    );
  } catch (err) {
    if (!isConditionalCheckFailed(err)) throw err;
  }

  const { RoundResults, Summary, SummaryRev, Rev, ...rest } = runItem;
  return { ...rest, Format: SHARED_RUN_FORMAT };
}

// Stores one player's result for one round of a shared run and counts it.
// 1. The result goes in its own cell item (written only if it is new or changed).
// 2. The round item gets that player's time in a single UpdateItem that also
//    returns the round as it was just before. If the time was already there the
//    condition fails and we stop: a resend or retry is never counted twice.
// 3. What that one change did (a new solve; a win moving to or from someone) is
//    added to the conversation's SharedStats.
// Step 1 and 2 are idempotent, so a request that failed part-way can simply
// be sent again.
async function recordSharedResult({ conversationID, runItem, update, timestamp }) {
  const sharedID = update.sharedID;
  const userID = update.senderID;
  const solveIndex = update.solveIndex;
  const time = update.time;
  const PK = `CONVO#${conversationID}`;
  const updated = String(timestamp || nowIso());
  const eventKey = sharedRoundEventKey(runItem, userID, solveIndex);

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          PK,
          SK: sharedCellKey(sharedID, solveIndex, userID),
          ItemType: "SHAREDCELL",
          ConversationID: conversationID,
          SharedID: sharedID,
          SolveIndex: solveIndex,
          UserID: userID,
          Time: time,
          Event: eventKey,
          UpdatedAt: updated,
        },
        ConditionExpression: "attribute_not_exists(SK) OR #time <> :time",
        ExpressionAttributeNames: { "#time": "Time" },
        ExpressionAttributeValues: { ":time": time },
      })
    );
  } catch (err) {
    // Same time already stored. Still go on to the round: if an earlier
    // attempt stopped after the cell, this is what finishes it.
    if (!isConditionalCheckFailed(err)) throw err;
  }

  let before;
  try {
    const out = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK, SK: sharedRoundKey(sharedID, solveIndex) },
        UpdateExpression:
          "SET #t = :time, ItemType = :itemType, SharedID = :sid, SolveIndex = :idx, UpdatedAt = :updated",
        ConditionExpression: "attribute_not_exists(#t) OR #t <> :time",
        ExpressionAttributeNames: { "#t": roundTimeAttribute(userID) },
        ExpressionAttributeValues: {
          ":time": time,
          ":itemType": "SHAREDROUND",
          ":sid": sharedID,
          ":idx": solveIndex,
          ":updated": updated,
        },
        ReturnValues: "ALL_OLD",
      })
    );
    before = roundTimesFromItem(out.Attributes);
  } catch (err) {
    if (isConditionalCheckFailed(err)) return;
    throw err;
  }

  const deltaStats = buildRoundTransitionDelta({
    before,
    userID,
    time,
    eventFor: (participantID) => sharedRoundEventKey(runItem, participantID, solveIndex),
  });
  await applySharedStatsToConversation({
    conversationID,
    deltaStats,
    timestamp: updated,
    ensureEventKeys: sharedRunEventKeys(runItem),
  });
}

async function processSharedMessageEffects({
  conversationID,
  text,
  memberIDs,
  timestamp,
}) {
  const sharedPayload = normalizeSharedPayload(text);
  if (sharedPayload?.sharedID) {
    const existingRun = await getSharedRun(conversationID, sharedPayload.sharedID);
    if (!existingRun) {
      const item = buildSharedRunItem({
        conversationID,
        sharedID: sharedPayload.sharedID,
        payload: sharedPayload,
        participantIDs: memberIDs,
        createdAt: timestamp,
      });
      try {
        await ddb.send(
          new PutCommand({
            TableName: TABLE,
            Item: item,
            ConditionExpression: "attribute_not_exists(SK)",
          })
        );
      } catch (e) {
        // Same run posted twice at once: the first one already counted it.
        if (isConditionalCheckFailed(e)) return;
        throw e;
      }

      const deltaStats = createEmptyStatsDelta();
      deltaStats.TotalSessions = 1;
      const eventKey = normalizeEvent(
        sharedPayload.creatorEvent || sharedPayload.event || sharedPayload.opponentEvent || "333"
      );
      const members = normalizeMemberIDs(memberIDs);
      deltaStats.ByEvent[eventKey] = {
        Sessions: 1,
        ByUser: Object.fromEntries(members.map((userID) => [userID, { Sessions: 1 }])),
      };
      members.forEach((userID) => {
        deltaStats.ByUser[userID] = { Sessions: 1 };
      });

      await applySharedStatsToConversation({
        conversationID,
        deltaStats,
        timestamp,
        ensureUserIDs: members,
        ensureEventKeys: sharedRunEventKeys(item),
      });
    }
    return;
  }

  const updatePayload = parseSharedUpdateMessage(text);
  if (!updatePayload?.sharedID) {
    const extendPayload = parseSharedExtendMessage(text);
    if (!extendPayload?.sharedID) return;

    const runItem = await getSharedRun(conversationID, extendPayload.sharedID);
    if (!runItem) return;

    const creatorEvents = Array.isArray(extendPayload.creatorEvents) ? extendPayload.creatorEvents : [];
    const opponentEvents = Array.isArray(extendPayload.opponentEvents) ? extendPayload.opponentEvents : [];
    const creatorScrambles = Array.isArray(extendPayload.creatorScrambles)
      ? extendPayload.creatorScrambles
      : [];
    const opponentScrambles = Array.isArray(extendPayload.opponentScrambles)
      ? extendPayload.opponentScrambles
      : [];

    const runKey = {
      PK: `CONVO#${conversationID}`,
      SK: getSharedRunKey(extendPayload.sharedID),
    };
    // list_append is atomic, so two extensions arriving together both land.
    const appended = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: runKey,
        UpdateExpression:
          "SET CreatorEvents = list_append(if_not_exists(CreatorEvents, :empty), :creatorEvents), OpponentEvents = list_append(if_not_exists(OpponentEvents, :empty), :opponentEvents), CreatorScrambles = list_append(if_not_exists(CreatorScrambles, :empty), :creatorScrambles), OpponentScrambles = list_append(if_not_exists(OpponentScrambles, :empty), :opponentScrambles), UpdatedAt = :updated",
        ExpressionAttributeValues: {
          ":empty": [],
          ":creatorEvents": creatorEvents,
          ":opponentEvents": opponentEvents,
          ":creatorScrambles": creatorScrambles,
          ":opponentScrambles": opponentScrambles,
          ":updated": String(timestamp || nowIso()),
        },
        ReturnValues: "ALL_NEW",
      })
    );
    const nextCount = Math.max(
      Number(extendPayload.count || 0),
      (appended.Attributes?.CreatorScrambles || []).length,
      (appended.Attributes?.OpponentScrambles || []).length
    );
    try {
      // Count only ever grows, so a slower writer can't shrink it.
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: runKey,
          UpdateExpression: "SET #count = :count",
          ConditionExpression: "attribute_not_exists(#count) OR #count < :count",
          ExpressionAttributeNames: { "#count": "Count" },
          ExpressionAttributeValues: { ":count": nextCount },
        })
      );
    } catch (e) {
      if (!isConditionalCheckFailed(e)) throw e;
    }
    return;
  }

  if (!Number.isInteger(updatePayload.solveIndex) || updatePayload.solveIndex < 0) return;

  const storedRun = await getSharedRun(conversationID, updatePayload.sharedID);
  if (!storedRun) return;
  const runItem = await migrateLegacySharedRun(conversationID, storedRun);

  await recordSharedResult({ conversationID, runItem, update: updatePayload, timestamp });
}

async function getConversationMeta(conversationID) {
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `CONVO#${conversationID}`, SK: "META" },
      ConsistentRead: true,
    })
  );
  return out.Item || null;
}

async function listConversationMembers(conversationID) {
  const out = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
      ExpressionAttributeValues: {
        ":pk": `CONVO#${conversationID}`,
        ":pfx": "MEMBER#",
      },
      ConsistentRead: true,
    })
  );
  return out.Items || [];
}

async function createConversationRecords({
  conversationID,
  conversationType,
  memberIDs,
  name = "",
  createdBy = "",
}) {
  const members = normalizeMemberIDs(memberIDs);
  const ts = nowIso();
  const meta = buildConversationMetaItem({
    conversationID,
    conversationType,
    memberIDs: members,
    name,
    createdBy,
    createdAt: ts,
  });
  const memberItems = buildConversationMemberItems(
    conversationID,
    members,
    conversationType,
    ts
  );
  const userItems = buildUserConversationItems({
    conversationID,
    conversationType,
    memberIDs: members,
    name,
    createdAt: ts,
  });

  await batchWriteRequestsWithRetry(
    [meta, ...memberItems, ...userItems].map((Item) => ({ PutRequest: { Item } }))
  );

  return { meta, members: memberItems, userItems };
}

async function ensureLegacyConversationRecords(conversationID, actorUserID = "") {
  const existing = await getConversationMeta(conversationID);
  if (existing) {
    const members = await listConversationMembers(conversationID);
    return { meta: existing, members, created: false };
  }

  const legacyMembers = parseLegacyDmConversationID(conversationID);
  if (!legacyMembers) return { meta: null, members: [], created: false };
  if (actorUserID && !legacyMembers.includes(String(actorUserID || "").trim())) {
    return { meta: null, members: [], created: false };
  }

  const created = await createConversationRecords({
    conversationID,
    conversationType: "DM",
    memberIDs: legacyMembers,
    createdBy: actorUserID || legacyMembers[0],
  });

  return { meta: created.meta, members: created.members, created: true };
}

async function touchConversationActivity({
  conversationID,
  meta,
  members,
  timestamp,
  preview,
}) {
  const ts = String(timestamp || nowIso());
  const lastMessagePreview = String(preview || "").slice(0, 280);
  const memberItems = Array.isArray(members) ? members : [];
  const memberIDs = memberItems
    .map((item) => String(item?.UserID || "").trim())
    .filter(Boolean);
  const type = normalizeConversationType(meta?.ConversationType);
  const name = String(meta?.Name || "").trim();

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `CONVO#${conversationID}`, SK: "META" },
      UpdateExpression:
        "SET LastMessageAt = :last, LastMessagePreview = :preview, UpdatedAt = :updated, MemberCount = :count",
      ExpressionAttributeValues: {
        ":last": ts,
        ":preview": lastMessagePreview,
        ":updated": ts,
        ":count": memberIDs.length,
      },
    })
  );

  await Promise.all(
    memberIDs.map((userID) => {
      const otherMemberIDs = memberIDs.filter((id) => id !== userID);
      const displayName = type === "DM" ? otherMemberIDs[0] || userID : name || conversationID;
      return ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { PK: `USER#${userID}`, SK: `CONVO#${conversationID}` },
          UpdateExpression:
            "SET ConversationID = :cid, ConversationType = :type, #name = :name, DisplayName = :displayName, OtherUserID = :other, MemberIDs = :members, LastMessageAt = :last, LastMessagePreview = :preview, UpdatedAt = :updated, ItemType = :itemType",
          ExpressionAttributeNames: {
            "#name": "Name",
          },
          ExpressionAttributeValues: {
            ":cid": conversationID,
            ":type": type,
            ":name": name,
            ":displayName": displayName,
            ":other": type === "DM" ? otherMemberIDs[0] || null : null,
            ":members": memberIDs,
            ":last": ts,
            ":preview": lastMessagePreview,
            ":updated": ts,
            ":itemType": "USERCONVO",
          },
        })
      );
    })
  );
}

function normalizeGroupID(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9#_-]/g, "")
    .slice(0, 120);
}

function buildGroupMetaItem({
  groupID,
  name,
  ownerID,
  memberIDs,
  conversationID,
  color = "",
  photo = "",
  isJoinable = false,
  joinCode = "",
  isStreamRoom = false,
  createdAt,
}) {
  const ts = String(createdAt || nowIso());
  const members = normalizeMemberIDs(memberIDs);
  return {
    PK: `GROUP#${groupID}`,
    SK: "META",
    ItemType: "GROUP",
    GroupID: groupID,
    Name: String(name || "").trim(),
    OwnerID: String(ownerID || "").trim(),
    ConversationID: String(conversationID || "").trim(),
    MemberCount: members.length,
    Color: String(color || "").trim(),
    Photo: String(photo || "").trim(),
    IsJoinable: isJoinable === true,
    JoinCode: String(joinCode || groupID || "").trim() || groupID,
    IsStreamRoom: isStreamRoom === true,
    CreatedAt: ts,
    UpdatedAt: ts,
  };
}

function buildGroupMemberItems({ groupID, memberIDs, ownerID, createdAt }) {
  const ts = String(createdAt || nowIso());
  return normalizeMemberIDs(memberIDs).map((userID) => ({
    PK: `GROUP#${groupID}`,
    SK: `MEMBER#${userID}`,
    ItemType: "GROUPMEMBER",
    GroupID: groupID,
    UserID: userID,
    Role: userID === ownerID ? "OWNER" : "MEMBER",
    JoinedAt: ts,
    CreatedAt: ts,
    UpdatedAt: ts,
  }));
}

function buildUserGroupItems({
  groupID,
  memberIDs,
  ownerID,
  name,
  conversationID,
  color = "",
  photo = "",
  isJoinable = false,
  joinCode = "",
  isStreamRoom = false,
  createdAt,
}) {
  const ts = String(createdAt || nowIso());
  return normalizeMemberIDs(memberIDs).map((userID) => ({
    PK: `USER#${userID}`,
    SK: `GROUP#${groupID}`,
    ItemType: "USERGROUP",
    GroupID: groupID,
    Name: String(name || "").trim(),
    ConversationID: String(conversationID || "").trim(),
    Role: userID === ownerID ? "OWNER" : "MEMBER",
    Color: String(color || "").trim(),
    Photo: String(photo || "").trim(),
    IsJoinable: isJoinable === true,
    JoinCode: String(joinCode || groupID || "").trim() || groupID,
    IsStreamRoom: isStreamRoom === true,
    CreatedAt: ts,
    UpdatedAt: ts,
  }));
}

async function syncConversationMembership({
  conversationID,
  conversationType,
  memberIDs,
  name = "",
  lastMessageAt = null,
  lastMessagePreview = "",
  timestamp,
}) {
  const ts = String(timestamp || nowIso());
  const members = normalizeMemberIDs(memberIDs);
  const type = normalizeConversationType(conversationType);
  const lastAt = lastMessageAt || null;
  const lastPreview = String(lastMessagePreview || "");

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `CONVO#${conversationID}`, SK: "META" },
      UpdateExpression:
        "SET ConversationType = :type, #name = :name, MemberCount = :count, UpdatedAt = :updated",
      ExpressionAttributeNames: {
        "#name": "Name",
      },
      ExpressionAttributeValues: {
        ":type": type,
        ":name": String(name || "").trim(),
        ":count": members.length,
        ":updated": ts,
      },
    })
  );

  await Promise.all(
    members.map((userID) => {
      const otherMemberIDs = members.filter((id) => id !== userID);
      const displayName =
        type === "DM" ? otherMemberIDs[0] || userID : String(name || "").trim() || conversationID;

      return ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { PK: `USER#${userID}`, SK: `CONVO#${conversationID}` },
          UpdateExpression:
            "SET ConversationID = :cid, ConversationType = :type, #name = :name, DisplayName = :displayName, OtherUserID = :other, MemberIDs = :members, LastMessageAt = :last, LastMessagePreview = :preview, UpdatedAt = :updated, ItemType = :itemType, CreatedAt = if_not_exists(CreatedAt, :created)",
          ExpressionAttributeNames: {
            "#name": "Name",
          },
          ExpressionAttributeValues: {
            ":cid": conversationID,
            ":type": type,
            ":name": String(name || "").trim(),
            ":displayName": displayName,
            ":other": type === "DM" ? otherMemberIDs[0] || null : null,
            ":members": members,
            ":last": lastAt,
            ":preview": lastPreview,
            ":updated": ts,
            ":itemType": "USERCONVO",
            ":created": ts,
          },
        })
      );
    })
  );
}

async function getGroupMeta(groupID) {
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `GROUP#${groupID}`, SK: "META" },
      ConsistentRead: true,
    })
  );
  return out.Item || null;
}

async function listGroupMembers(groupID) {
  const out = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
      ExpressionAttributeValues: {
        ":pk": `GROUP#${groupID}`,
        ":pfx": "MEMBER#",
      },
      ConsistentRead: true,
    })
  );
  return out.Items || [];
}

async function isUserInGroup(groupID, userID) {
  if (!groupID || !userID) return false;
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `GROUP#${groupID}`, SK: `MEMBER#${userID}` },
      ConsistentRead: true,
    })
  );
  return !!out.Item;
}

async function getUserProfile(userID) {
  const id = String(userID || "").trim();
  if (!id) return null;

  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${id}`, SK: "PROFILE" },
      ConsistentRead: true,
    })
  );

  return out.Item || null;
}

// Read-only lookups (visibility, author names, the feed). Never use this for a
// read-modify-write: it can be up to PTS_PROFILE_CACHE_MS old for writes made
// outside this process.
function getCachedUserProfile(userID) {
  return profileCache.get(userID, getUserProfile);
}

// Followers allowed to see this user's posts, for live post notifications.
async function listPostAudienceIDs(userID) {
  const profile = await getCachedUserProfile(userID);
  if (!profile) return [];
  return getFollowers(profile).filter(
    (followerID) =>
      buildViewerAccess(followerID, profile, { Friends: [userID] }).canView.posts === true
  );
}

function normalizeNotificationAuthor(profile, fallbackUserID = "") {
  const userID = String(profile?.PK || "").startsWith("USER#")
    ? String(profile.PK).slice(5)
    : String(fallbackUserID || "").trim();

  return {
    userID,
    name: String(profile?.Name || profile?.Username || fallbackUserID || "").trim(),
    username: String(profile?.Username || fallbackUserID || "").trim(),
    color: String(profile?.Color || "#cccccc").trim() || "#cccccc",
    profileEvent: String(profile?.ProfileEvent || "333").trim() || "333",
    profileScramble: String(profile?.ProfileScramble || "").trim(),
    tagColorCatalog: profile?.TagColorCatalog || null,
  };
}

function normalizeNotificationGroup(group) {
  if (!group) return null;
  return {
    groupID: String(group?.GroupID || "").trim(),
    name: String(group?.Name || group?.GroupID || "").trim(),
    color: String(group?.Color || "#7f8c8d").trim() || "#7f8c8d",
  };
}

function buildNotificationMessage(item = {}) {
  return {
    sender: item.SenderID,
    text: item.Text,
    note: item.Note ?? "",
    timestamp: item.CreatedAt,
    messageType: item.MessageType || null,
    postType: item.PostType || null,
    solveList: Array.isArray(item.SolveList) ? item.SolveList : [],
    statShare: item.StatShare ?? null,
  };
}

async function buildUserPostNotificationPayload(postItem, ownerUserID) {
  const authorProfile = await getCachedUserProfile(ownerUserID);
  return {
    type: "post.created",
    scope: "USER",
    ownerUserID,
    post: postItem,
    author: normalizeNotificationAuthor(authorProfile, ownerUserID),
  };
}

async function buildGroupPostNotificationPayload(postItem, groupID, authorID) {
  const [group, authorProfile] = await Promise.all([
    getGroupMeta(groupID),
    getCachedUserProfile(authorID),
  ]);

  return {
    type: "post.created",
    scope: "GROUP",
    groupID,
    post: postItem,
    group: normalizeNotificationGroup(group),
    author: normalizeNotificationAuthor(authorProfile, authorID),
  };
}

// -------------------- Auth --------------------
// Every /api route except health and the two sign-in routes needs a bearer
// token. The middleware also pins actor fields in the body (userID, senderID,
// hostID, ...) to the token, and app.param pins :userID segments.
// Rate limits (server/lib/rateLimit.js). Behind a reverse proxy set
// PTS_TRUST_PROXY (e.g. "1") so req.ip is the client, not the proxy.
app.set("trust proxy", process.env.PTS_TRUST_PROXY || "loopback");
const envLimit = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
// Per IP across the whole API: blunts floods without hurting a venue full of
// people on one wifi.
app.use(
  "/api",
  rateLimitMiddleware(
    createRateLimiter({ windowMs: 60000, max: envLimit("PTS_RATE_LIMIT_IP_PER_MIN", 3000) }),
    (req) => (req.path === "/health" ? "" : `ip:${req.ip}`)
  )
);
// Sign-in and sign-up: per IP, and per username for password guessing.
app.use(
  ["/api/auth/signin", "/api/auth/signup"],
  rateLimitMiddleware(
    createRateLimiter({ windowMs: 60000, max: envLimit("PTS_RATE_LIMIT_AUTH_IP_PER_MIN", 60) }),
    (req) => (req.method === "POST" ? `authip:${req.ip}` : "")
  )
);
// Routes that send email or redeem email links: per IP, kept low because each
// one can send an email or try a token.
app.use(
  ["/api/auth/forgot-password", "/api/auth/reset-password", "/api/auth/verify-email"],
  rateLimitMiddleware(
    createRateLimiter({ windowMs: 15 * 60000, max: envLimit("PTS_RATE_LIMIT_EMAIL_IP_PER_15MIN", 20) }),
    (req) => (req.method === "POST" ? `emailip:${req.ip}` : "")
  )
);
app.use(
  "/api/auth/signin",
  rateLimitMiddleware(
    createRateLimiter({ windowMs: 5 * 60000, max: envLimit("PTS_RATE_LIMIT_SIGNIN_PER_5MIN", 10) }),
    (req) =>
      req.method === "POST"
        ? `signin:${String(req.body?.username ?? req.body?.identifier ?? "").trim().toLowerCase()}`
        : ""
  )
);
app.use("/api", buildAuthMiddleware());
// Per signed-in user, after auth so the key is the verified userID.
app.use(
  "/api",
  rateLimitMiddleware(
    createRateLimiter({ windowMs: 60000, max: envLimit("PTS_RATE_LIMIT_USER_PER_MIN", 900) }),
    (req) => (req.auth?.userID ? `user:${req.auth.userID}` : "")
  )
);
app.param("userID", userIDParamGuard);

// Session/event list changes and WCA imports reach the user's other devices once the
// request succeeds (see publishSolveSync). Solve routes publish from their handlers.
const SESSIONS_SYNC_ROUTES = [/^\/api\/session(\/|$)/i, /^\/api\/customEvent(\/|$)/i];
app.use("/api", (req, res, next) => {
  if (req.method === "GET") return next();
  const url = `/api${req.path}`;
  const isSessionsRoute = SESSIONS_SYNC_ROUTES.some((pattern) => pattern.test(url));
  const isWcaImport = url === "/api/wca/import";
  if (!isSessionsRoute && !isWcaImport) return next();

  res.on("finish", () => {
    const userID = req.auth?.userID;
    if (!userID || res.statusCode >= 300) return;
    publishSessionsSync(req, userID, { reason: isWcaImport ? "wca-import" : "sessions" });
    // Deleting a session removes its solves; an import adds many.
    if (isWcaImport || req.method === "DELETE") {
      publishSolveSync(req, userID, { op: "bulk", allScopes: true });
    }
  });
  next();
});

// -------------------- Visibility --------------------
// GET routes that read another user's data, keyed by the privacy section that
// gates them. The owner's :userID is the path segment right after the prefix.
// Profile stat cards read sessions and recent solves; everything else on the
// stats page needs fullStats.
const SECTION_GET_PREFIXES = [
  ["/api/sessions/", "profileStats"],
  ["/api/sessionStats/", "profileStats"],
  ["/api/eventStats/", "profileStats"],
  ["/api/solvesLastN/", "profileStats"],
  ["/api/tagStats/", "fullStats"],
  ["/api/tagStatsList/", "fullStats"],
  ["/api/tagValues/", "fullStats"],
  ["/api/dayBuckets/", "fullStats"],
  ["/api/wca/competitions/", "fullStats"],
  ["/api/solves/", "fullStats"],
  ["/api/solveWindow/", "fullStats"],
  ["/api/topResults/", "fullStats"],
  ["/api/solvesByTag/", "fullStats"],
  ["/api/solvesScoped/", "fullStats"],
  ["/api/posts/", "posts"],
];

// Most recent solves a profileStats-only viewer may read per request; the
// profile page asks for 200.
const PROFILE_SOLVES_LIMIT = 200;

async function getViewerAccess(req, ownerID, ownerProfile = null) {
  const viewerID = String(req.auth?.userID || "").trim();
  const isAdminViewer = !!req.auth?.isAdmin;
  const [owner, viewerProfile] = await Promise.all([
    ownerProfile || getCachedUserProfile(ownerID),
    viewerID && viewerID !== ownerID && !isAdminViewer ? getCachedUserProfile(viewerID) : null,
  ]);
  if (!owner) return null;
  return { owner, viewerProfile, access: buildViewerAccess(viewerID, owner, viewerProfile, { isAdmin: isAdminViewer }) };
}

// Map of section -> allowed for this viewer, or null when everything is.
async function getViewerCanView(req, ownerID) {
  const viewerID = String(req.auth?.userID || "").trim();
  if (req.auth?.isAdmin || (viewerID && viewerID === ownerID)) return null;
  const resolved = await getViewerAccess(req, ownerID);
  // A missing profile has nothing to protect; let the route answer as before.
  if (!resolved) return null;
  return resolved.access.canView;
}

async function canViewSection(req, ownerID, section) {
  const canView = await getViewerCanView(req, ownerID);
  return canView === null || canView[section] === true;
}

// People the signed-in user may not start a chat with or add to a group chat
// (their "messages" setting). Only for new chats: ones that already exist keep
// working. People with no profile are left to the route.
async function listUnreachableMembers(req, memberIDs) {
  const others = memberIDs.filter((id) => id !== req.auth.userID);
  const allowed = await mapWithConcurrency(others, 25, (id) => canViewSection(req, id, "messages"));
  return others.filter((_, i) => !allowed[i]);
}

function sendUnreachable(res, ids) {
  const names = ids.slice(0, 3).map((id) => `@${id}`).join(", ");
  const more = ids.length > 3 ? ` and ${ids.length - 3} more` : "";
  return res.status(403).json({
    error: `${names}${more} ${ids.length === 1 ? "limits" : "limit"} who can message them`,
    code: "MESSAGES_PRIVATE",
    userIDs: ids,
  });
}

app.use("/api", async (req, res, next) => {
  if (req.method !== "GET") return next();
  const url = `/api${req.path}`;
  // Case-insensitive like Express's routing, or /api/Solves/<user> skips this.
  const match = SECTION_GET_PREFIXES.find(([prefix]) => startsWithIgnoreCase(url, prefix));
  if (!match) return next();

  const [prefix, section] = match;
  const ownerID = decodeURIComponent(url.slice(prefix.length).split("/")[0] || "").trim();
  if (!ownerID) return next();

  try {
    const canView = await getViewerCanView(req, ownerID);
    if (canView === null) return next();
    // Full stats covers everything the profile cards read.
    if (section === "profileStats" && canView.fullStats === true) return next();
    if (canView[section] === true) {
      if (prefix === "/api/solvesLastN/") {
        const n = Number(req.query?.n || 100);
        req.query.n = String(Math.max(1, Math.min(PROFILE_SOLVES_LIMIT, n || 100)));
      }
      return next();
    }
    return res.status(403).json({ error: "This is private", code: "PRIVATE", section });
  } catch (e) {
    console.error("Visibility check error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Date of the Terms/Privacy text in src/components/Legal. Bump it when they
// change so we know which version each account agreed to.
const TERMS_VERSION = "2026-12-27";

function authItemKey(userID) {
  return { PK: `USER#${userID}`, SK: "AUTH" };
}

async function getAuthItem(userID) {
  const out = await ddb.send(new GetCommand({ TableName: TABLE, Key: authItemKey(userID) }));
  return out.Item || null;
}

async function getProfileItem(userID) {
  const out = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { PK: `USER#${userID}`, SK: "PROFILE" } })
  );
  return out.Item || null;
}

function publicAuthResponse(userID, profile) {
  return {
    ok: true,
    token: signToken(userID),
    userID,
    user: profile || null,
    profileExists: !!profile,
  };
}

// Email lives only on the AUTH item (never on PROFILE, which other users can
// read). EMAIL#<address> -> UserID keeps addresses unique and lets people sign
// in with their email. One-time links are EMAILTOKEN#<sha256> items.
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const emailSendLimiter = createRateLimiter({ windowMs: 15 * 60000, max: 3 });

// USERNAME#<lowercase> -> UserID keeps usernames unique regardless of case
// ("Sam" can't be registered next to "sam") and lets people sign in with any
// capitalisation. The UserID keeps the case it was registered with.
function usernameIndexKey(username) {
  return { PK: `USERNAME#${usernameKey(username)}`, SK: "USERNAME" };
}

async function getUserIDForUsername(username) {
  const out = await ddb.send(new GetCommand({ TableName: TABLE, Key: usernameIndexKey(username) }));
  return out.Item?.UserID || null;
}

// Signing in by username: the registered spelling, falling back to the exact
// text for accounts made before the index existed.
async function resolveUsername(identifier) {
  const typed = normalizeUsername(identifier);
  const indexed = await getUserIDForUsername(typed);
  if (!indexed || indexed === typed) return indexed || typed;
  // Two old accounts that differ only by case: the exact spelling wins.
  return (await getAuthItem(typed)) ? typed : indexed;
}

async function claimUsername(username) {
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { ...usernameIndexKey(username), ItemType: "USERNAME_INDEX", UserID: username, CreatedAt: nowIso() },
        ConditionExpression: "attribute_not_exists(PK) OR UserID = :u",
        ExpressionAttributeValues: { ":u": username },
      })
    );
    return true;
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") return false;
    throw e;
  }
}

async function releaseUsername(username) {
  await ddb
    .send(
      new DeleteCommand({
        TableName: TABLE,
        Key: usernameIndexKey(username),
        ConditionExpression: "UserID = :u",
        ExpressionAttributeValues: { ":u": username },
      })
    )
    .catch((e) => {
      if (e?.name !== "ConditionalCheckFailedException") throw e;
    });
}

// Tokens issued before an account's last password change are refused
// (lib/auth.js). Cached briefly so this isn't a read per request; this
// process updates its own cache when a password changes, and it's the only
// API process.
const TOKEN_CUTOFF_TTL_MS = 60 * 1000;
const tokenCutoffCache = new Map(); // userID -> { cutoff, expiresAt }

async function getTokensValidAfter(userID) {
  const cached = tokenCutoffCache.get(userID);
  if (cached && cached.expiresAt > Date.now()) return cached.cutoff;
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: authItemKey(userID),
      ProjectionExpression: "TokensValidAfter",
    })
  );
  const cutoff = Number(out.Item?.TokensValidAfter || 0);
  tokenCutoffCache.set(userID, { cutoff, expiresAt: Date.now() + TOKEN_CUTOFF_TTL_MS });
  if (tokenCutoffCache.size > 50000) tokenCutoffCache.clear();
  return cutoff;
}
setTokensValidAfterLookup(getTokensValidAfter);

// Saves a new password and signs out every other device. Returns a fresh
// token for the device that made the change.
async function setPasswordAndRevokeSessions(userID, newPassword) {
  const nowSec = Math.floor(Date.now() / 1000);
  const ts = nowIso();
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: authItemKey(userID),
      UpdateExpression: "SET PasswordHash = :h, PasswordChangedAt = :ts, TokensValidAfter = :cut, UpdatedAt = :ts",
      ConditionExpression: "attribute_exists(PK)",
      ExpressionAttributeValues: { ":h": await hashPassword(newPassword), ":ts": ts, ":cut": nowSec },
    })
  );
  tokenCutoffCache.set(userID, { cutoff: nowSec, expiresAt: Date.now() + TOKEN_CUTOFF_TTL_MS });
  return signToken(userID);
}

function emailIndexKey(email) {
  return { PK: `EMAIL#${email}`, SK: "EMAIL" };
}

async function getUserIDForEmail(email) {
  const out = await ddb.send(new GetCommand({ TableName: TABLE, Key: emailIndexKey(email) }));
  return out.Item?.UserID || null;
}

// Claims an address for a user. Returns false if another account has it.
async function claimEmail(email, userID) {
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { ...emailIndexKey(email), ItemType: "EMAIL_INDEX", UserID: userID, CreatedAt: nowIso() },
        ConditionExpression: "attribute_not_exists(PK) OR UserID = :u",
        ExpressionAttributeValues: { ":u": userID },
      })
    );
    return true;
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") return false;
    throw e;
  }
}

async function releaseEmail(email, userID) {
  if (!email) return;
  await ddb
    .send(
      new DeleteCommand({
        TableName: TABLE,
        Key: emailIndexKey(email),
        ConditionExpression: "UserID = :u",
        ExpressionAttributeValues: { ":u": userID },
      })
    )
    .catch((e) => {
      if (e?.name !== "ConditionalCheckFailedException") throw e;
    });
}

function hashEmailToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

async function createEmailToken({ purpose, userID, email, ttlMs }) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + ttlMs;
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        PK: `EMAILTOKEN#${hashEmailToken(token)}`,
        SK: "TOKEN",
        ItemType: "EMAIL_TOKEN",
        Purpose: purpose,
        UserID: userID,
        Email: email,
        ExpiresAt: expiresAt,
        // Lets DynamoDB TTL clean these up if it's turned on for the table.
        ExpiresAtEpoch: Math.ceil(expiresAt / 1000),
        CreatedAt: nowIso(),
      },
    })
  );
  return token;
}

// Reads a link without using it up (to validate input first).
async function peekEmailToken(token, purpose) {
  const raw = String(token || "").trim();
  if (!raw || raw.length > 200) return null;
  const out = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { PK: `EMAILTOKEN#${hashEmailToken(raw)}`, SK: "TOKEN" } })
  );
  const item = out.Item;
  if (!item || item.Purpose !== purpose || Number(item.ExpiresAt) < Date.now()) return null;
  return item;
}

// Single use: the delete is the redeem, so a link can't be used twice.
async function redeemEmailToken(token, purpose) {
  const raw = String(token || "").trim();
  if (!raw || raw.length > 200) return null;
  try {
    const out = await ddb.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { PK: `EMAILTOKEN#${hashEmailToken(raw)}`, SK: "TOKEN" },
        ConditionExpression: "attribute_exists(PK) AND Purpose = :p",
        ExpressionAttributeValues: { ":p": purpose },
        ReturnValues: "ALL_OLD",
      })
    );
    const item = out.Attributes;
    if (!item || Number(item.ExpiresAt) < Date.now()) return null;
    return item;
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") return null;
    throw e;
  }
}

// Never fails the request that triggered it: the account change is already
// saved, and the user can ask for another email.
async function sendVerificationFor(userID, email) {
  try {
    const token = await createEmailToken({ purpose: "verify", userID, email, ttlMs: EMAIL_VERIFY_TTL_MS });
    await sendVerificationEmail({ to: email, username: userID, token });
    return true;
  } catch (e) {
    console.error("Verification email failed:", e?.name || e, e?.message || "");
    return false;
  }
}

function accountEmailFields(authItem) {
  return {
    email: authItem?.Email || null,
    emailVerified: !!authItem?.EmailVerified,
  };
}

app.post("/api/auth/signup", async (req, res) => {
  if (!requirePkSk(res)) return;

  let claimedEmail = "";
  let claimedUsername = false;
  let username = "";
  try {
    username = normalizeUsername(req.body?.username ?? req.body?.userID);
    const password = req.body?.password;
    const email = normalizeEmail(req.body?.email);

    const usernameError = validateUsername(username);
    if (usernameError) return res.status(400).json({ error: usernameError });
    const emailError = validateEmail(email);
    if (emailError) return res.status(400).json({ error: emailError, code: "INVALID_EMAIL" });
    const passwordError = validatePassword(password, { username });
    if (passwordError) return res.status(400).json({ error: passwordError, code: "WEAK_PASSWORD" });
    if (req.body?.acceptTerms !== true) {
      return res.status(400).json({
        error: "You must be 13 or older and agree to the Terms and Privacy Policy",
        code: "TERMS_REQUIRED",
      });
    }

    const [existingAuth, profile] = await Promise.all([
      getAuthItem(username),
      getProfileItem(username),
    ]);

    if (existingAuth) {
      return res.status(409).json({ error: "That username is taken", code: "USERNAME_TAKEN" });
    }

    // A profile from before passwords existed. Claiming it is only allowed
    // when PTS_ALLOW_LEGACY_CLAIM=true (pre-launch migration window).
    if (profile && !ALLOW_LEGACY_CLAIM) {
      return res.status(409).json({
        error: "That username already exists but has no password yet. Contact support to claim it.",
        code: "LEGACY_ACCOUNT",
      });
    }

    if (!(await claimUsername(username))) {
      return res.status(409).json({ error: "That username is taken", code: "USERNAME_TAKEN" });
    }
    claimedUsername = true;

    if (!(await claimEmail(email, username))) {
      await releaseUsername(username).catch(() => {});
      claimedUsername = false;
      return res.status(409).json({
        error: "That email is already used by another account. Try signing in or resetting your password.",
        code: "EMAIL_TAKEN",
      });
    }
    claimedEmail = email;

    const ts = nowIso();
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          ...authItemKey(username),
          ItemType: "AUTH",
          UserID: username,
          PasswordHash: await hashPassword(password),
          Email: email,
          EmailVerified: false,
          CreatedAt: ts,
          UpdatedAt: ts,
          ClaimedLegacyProfile: !!profile,
          TermsVersion: TERMS_VERSION,
          TermsAcceptedAt: ts,
        },
        ConditionExpression: "attribute_not_exists(PK)",
      })
    );
    claimedEmail = "";
    claimedUsername = false;
    await adminMetrics.registerUser(username, ts).catch((err) => console.warn("registerUser failed:", err));

    await sendVerificationFor(username, email);
    return res.json({ ...publicAuthResponse(username, profile), email, emailVerified: false });
  } catch (e) {
    if (claimedEmail) await releaseEmail(claimedEmail, username).catch(() => {});
    if (claimedUsername) await releaseUsername(username).catch(() => {});
    if (e?.name === "ConditionalCheckFailedException") {
      return res.status(409).json({ error: "That username is taken", code: "USERNAME_TAKEN" });
    }
    console.error("POST /api/auth/signup error:", e);
    return sendServerError(res, e);
  }
});

app.post("/api/auth/signin", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const identifier = String(req.body?.username ?? req.body?.identifier ?? req.body?.userID ?? "").trim();
    const password = req.body?.password;
    if (!identifier || typeof password !== "string") {
      return res.status(400).json({ error: "Username or email and password are required" });
    }

    const username = identifier.includes("@")
      ? await getUserIDForEmail(normalizeEmail(identifier))
      : await resolveUsername(identifier);
    if (!username) {
      return res.status(401).json({ error: "Invalid username, email or password", code: "INVALID_CREDENTIALS" });
    }

    const [authItem, profile] = await Promise.all([
      getAuthItem(username),
      getProfileItem(username),
    ]);

    if (!authItem) {
      if (profile) {
        return res.status(401).json({
          error: ALLOW_LEGACY_CLAIM
            ? "This account has no password yet. Use Sign up with this username to set one."
            : "This account has no password yet. Contact support to claim it.",
          code: "LEGACY_ACCOUNT",
        });
      }
      return res.status(401).json({ error: "Invalid username, email or password", code: "INVALID_CREDENTIALS" });
    }

    const valid = await verifyPassword(password, authItem.PasswordHash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid username, email or password", code: "INVALID_CREDENTIALS" });
    }

    return res.json({ ...publicAuthResponse(username, profile), ...accountEmailFields(authItem) });
  } catch (e) {
    console.error("POST /api/auth/signin error:", e);
    return sendServerError(res, e);
  }
});

app.post("/api/auth/verify-email", async (req, res) => {
  if (!requirePkSk(res)) return;
  try {
    const item = await redeemEmailToken(req.body?.token, "verify");
    if (!item) {
      return res.status(400).json({ error: "This link is invalid or has expired.", code: "BAD_TOKEN" });
    }
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: authItemKey(item.UserID),
          UpdateExpression: "SET EmailVerified = :t, EmailVerifiedAt = :ts, UpdatedAt = :ts",
          // Only if the account still uses the address the link was sent to.
          ConditionExpression: "attribute_exists(PK) AND Email = :e",
          ExpressionAttributeValues: { ":t": true, ":ts": nowIso(), ":e": item.Email },
        })
      );
    } catch (e) {
      if (e?.name === "ConditionalCheckFailedException") {
        return res.status(400).json({ error: "This link is for an email your account no longer uses.", code: "BAD_TOKEN" });
      }
      throw e;
    }
    return res.json({ ok: true, email: item.Email, emailVerified: true });
  } catch (e) {
    console.error("POST /api/auth/verify-email error:", e);
    return sendServerError(res, e);
  }
});

app.post("/api/auth/resend-verification", async (req, res) => {
  if (!requirePkSk(res)) return;
  try {
    const userID = req.auth.userID;
    const authItem = await getAuthItem(userID);
    if (!authItem?.Email) return res.status(400).json({ error: "Add an email first.", code: "NO_EMAIL" });
    if (authItem.EmailVerified) return res.json({ ok: true, ...accountEmailFields(authItem) });
    if (!emailSendLimiter.hit(`verify:${userID}`).allowed) {
      return res.status(429).json({ error: "We just sent one. Check your inbox (and spam), or try again in a few minutes.", code: "RATE_LIMITED" });
    }
    const sent = await sendVerificationFor(userID, authItem.Email);
    if (!sent) return res.status(502).json({ error: "Couldn't send the email right now. Try again later." });
    return res.json({ ok: true, ...accountEmailFields(authItem) });
  } catch (e) {
    console.error("POST /api/auth/resend-verification error:", e);
    return sendServerError(res, e);
  }
});

// Always answers the same way, so it can't be used to find out who has an
// account. Only verified addresses get reset links: a typo'd, never-confirmed
// address could belong to a stranger.
app.post("/api/auth/forgot-password", async (req, res) => {
  if (!requirePkSk(res)) return;
  const done = () =>
    res.json({ ok: true, message: "If that account has a confirmed email, we've sent a reset link to it." });
  try {
    const identifier = String(req.body?.identifier ?? req.body?.email ?? req.body?.username ?? "").trim();
    if (!identifier || identifier.length > 254) return done();
    if (!emailSendLimiter.hit(`reset:${identifier.toLowerCase()}`).allowed) return done();

    const userID = identifier.includes("@")
      ? await getUserIDForEmail(normalizeEmail(identifier))
      : await resolveUsername(identifier);
    if (!userID) return done();
    const authItem = await getAuthItem(userID);
    if (!authItem?.Email || !authItem.EmailVerified) return done();

    const token = await createEmailToken({
      purpose: "reset",
      userID,
      email: authItem.Email,
      ttlMs: PASSWORD_RESET_TTL_MS,
    });
    await sendPasswordResetEmail({ to: authItem.Email, username: userID, token }).catch((e) =>
      console.error("Password reset email failed:", e?.name || e, e?.message || "")
    );
    return done();
  } catch (e) {
    console.error("POST /api/auth/forgot-password error:", e);
    return done();
  }
});

app.post("/api/auth/reset-password", async (req, res) => {
  if (!requirePkSk(res)) return;
  try {
    const newPassword = req.body?.newPassword;
    // Strength is checked before the link is used up, so a weak attempt
    // doesn't burn it. The username check needs the token's account, which is
    // only known after redeeming, so it runs on a peek first.
    const basicError = validatePassword(newPassword);
    if (basicError) return res.status(400).json({ error: basicError, code: "WEAK_PASSWORD" });
    const peek = await peekEmailToken(req.body?.token, "reset");
    if (peek) {
      const nameError = validatePassword(newPassword, { username: peek.UserID });
      if (nameError) return res.status(400).json({ error: nameError, code: "WEAK_PASSWORD" });
    }

    const item = await redeemEmailToken(req.body?.token, "reset");
    if (!item) {
      return res.status(400).json({ error: "This reset link is invalid or has expired. Ask for a new one.", code: "BAD_TOKEN" });
    }
    await setPasswordAndRevokeSessions(item.UserID, newPassword);
    return res.json({ ok: true, username: item.UserID });
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") {
      return res.status(400).json({ error: "This reset link is invalid or has expired.", code: "BAD_TOKEN" });
    }
    console.error("POST /api/auth/reset-password error:", e);
    return sendServerError(res, e);
  }
});

// Add or change the account email. Needs the current password, and the new
// address starts unconfirmed.
app.post("/api/auth/email", async (req, res) => {
  if (!requirePkSk(res)) return;
  const userID = req.auth.userID;
  let claimed = "";
  try {
    const email = normalizeEmail(req.body?.email);
    const emailError = validateEmail(email);
    if (emailError) return res.status(400).json({ error: emailError, code: "INVALID_EMAIL" });

    const authItem = await getAuthItem(userID);
    if (!authItem || !(await verifyPassword(req.body?.currentPassword, authItem.PasswordHash))) {
      return res.status(401).json({ error: "Current password is incorrect", code: "INVALID_CREDENTIALS" });
    }
    if (authItem.Email === email) {
      return res.json({ ok: true, ...accountEmailFields(authItem) });
    }
    if (!emailSendLimiter.hit(`email:${userID}`).allowed) {
      return res.status(429).json({ error: "Too many email changes. Try again in a few minutes.", code: "RATE_LIMITED" });
    }
    if (!(await claimEmail(email, userID))) {
      return res.status(409).json({ error: "That email is already used by another account.", code: "EMAIL_TAKEN" });
    }
    claimed = email;

    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: authItemKey(userID),
        UpdateExpression: "SET Email = :e, EmailVerified = :f, UpdatedAt = :u REMOVE EmailVerifiedAt",
        ExpressionAttributeValues: { ":e": email, ":f": false, ":u": nowIso() },
      })
    );
    claimed = "";
    await releaseEmail(authItem.Email, userID);
    await sendVerificationFor(userID, email);
    return res.json({ ok: true, email, emailVerified: false });
  } catch (e) {
    if (claimed) await releaseEmail(claimed, userID).catch(() => {});
    console.error("POST /api/auth/email error:", e);
    return sendServerError(res, e);
  }
});

app.get("/api/auth/me", async (req, res) => {
  if (!requirePkSk(res)) return;
  try {
    const [profile, authItem] = await Promise.all([
      getProfileItem(req.auth.userID),
      getAuthItem(req.auth.userID),
    ]);
    return res.json({
      ok: true,
      userID: req.auth.userID,
      user: profile,
      profileExists: !!profile,
      isAdmin: !!req.auth.isAdmin,
      ...accountEmailFields(authItem),
    });
  } catch (e) {
    console.error("GET /api/auth/me error:", e);
    return sendServerError(res, e);
  }
});

app.post("/api/auth/password", async (req, res) => {
  if (!requirePkSk(res)) return;
  try {
    const userID = req.auth.userID;
    const currentPassword = req.body?.currentPassword;
    const newPassword = req.body?.newPassword;
    const passwordError = validatePassword(newPassword, { username: userID });
    if (passwordError) return res.status(400).json({ error: passwordError, code: "WEAK_PASSWORD" });

    const authItem = await getAuthItem(userID);
    if (!authItem || !(await verifyPassword(currentPassword, authItem.PasswordHash))) {
      return res.status(401).json({ error: "Current password is incorrect", code: "INVALID_CREDENTIALS" });
    }

    // Signs out every other device; this one gets a fresh token.
    const token = await setPasswordAndRevokeSessions(userID, newPassword);
    return res.json({ ok: true, token });
  } catch (e) {
    console.error("POST /api/auth/password error:", e);
    return sendServerError(res, e);
  }
});

// -------------------- Health --------------------
app.get("/api/health", (_, res) => res.json({ ok: true }));

app.get("/api/notifications/stream/:userID", (req, res) => {
  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const client = addNotificationClient(userID, res);
  writeSseEvent(res, "connected", {
    type: "stream.connected",
    userID,
    connectedAt: nowIso(),
  });

  req.on("close", () => {
    removeNotificationClient(userID, client.id);
  });
});

// -------------------- Admin: metrics --------------------
app.get("/api/admin/metrics", requireAdmin, async (req, res) => {
  try {
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    return res.json(await adminMetrics.get({ refresh }));
  } catch (e) {
    console.error("GET /api/admin/metrics error:", e);
    return sendServerError(res, e);
  }
});

// One-off full table scan that adds accounts made before the user registry
// existed. Safe to re-run.
app.post("/api/admin/metrics/rebuild-registry", requireAdmin, async (_, res) => {
  try {
    return res.json({ ok: true, ...(await adminMetrics.rebuildRegistry()) });
  } catch (e) {
    console.error("POST /api/admin/metrics/rebuild-registry error:", e);
    return sendServerError(res, e);
  }
});

// -------------------- Debug: table shape --------------------
app.get("/api/_table", requireAdmin, async (_, res) => {
  try {
    const out = await ddb.send(new DescribeTableCommand({ TableName: TABLE }));
    const t = out.Table || {};
    return res.json({
      TableName: t.TableName,
      KeySchema: t.KeySchema,
      AttributeDefinitions: t.AttributeDefinitions,
      GSIs: (t.GlobalSecondaryIndexes || []).map((g) => ({
        IndexName: g.IndexName,
        KeySchema: g.KeySchema,
        Projection: g.Projection,
      })),
    });
  } catch (e) {
    console.error("DescribeTable error:", e);
    return res.status(500).json({ error: String(e?.message || e) });
  }
});

// -------------------- USER --------------------
app.get("/api/user/:userID", async (req, res) => {
  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!requirePkSk(res)) return;

  try {
    const viewerID = String(req.auth?.userID || "").trim();
    const isAdminViewer = !!req.auth?.isAdmin;
    // The owner reading their own profile gets a fresh read; everyone else
    // can take the few-second cache.
    const [owner, viewerProfile] = await Promise.all([
      viewerID === userID ? getUserProfile(userID) : getCachedUserProfile(userID),
      viewerID && viewerID !== userID && !isAdminViewer ? getCachedUserProfile(viewerID) : null,
    ]);
    if (!owner) return res.status(404).json({ user: null });

    return res.json({
      user: sanitizeProfileForViewer(owner, viewerID, viewerProfile, { isAdmin: isAdminViewer }),
    });
  } catch (e) {
    console.error("GET /api/user error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.post("/api/user", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const {
      userID,
      name,
      username,
      color,
      profileEvent,
      profileScramble,
      chosenStats,
      headerStats,
      wcaid,
      cubeCollection,
      settings,
      tagConfig,
      tagCatalog,
      tagOptions,
    } = req.body || {};

    const id = String(userID || "").trim();
    if (!id) return res.status(400).json({ error: "Missing userID" });

    const ts = nowIso();

    const item = {
      PK: `USER#${id}`,
      SK: "PROFILE",
      ItemType: "PROFILE",

      Name: name ?? "",
      Username: username ?? id,
      Friends: [],
      Followers: [],
      FollowRequests: [],
      PrivateAccount: false,
      Privacy: normalizePrivacy(null),
      Posts: [],
      Color: color ?? "#2EC4B6",
      ProfileEvent: profileEvent ?? "333",
      ProfileScramble: profileScramble ?? "",
      ChosenStats: chosenStats ?? [],
      HeaderStats: headerStats ?? [],
      WCAID: wcaid ?? "",
      DateFounded: ts,
      CubeCollection: cubeCollection ?? [],
      Settings: settings ?? {},

      TagConfig: tagConfig ?? buildDefaultTagConfig(tagOptions),
      TagCatalog: tagCatalog ?? { Global: {}, ByEvent: {} },
      TagColorCatalog: { Global: {}, ByEvent: {} },

      CreatedAt: ts,
      UpdatedAt: ts,
    };

    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: item,
        ConditionExpression: "attribute_not_exists(PK)",
      })
    );
    await adminMetrics.registerUser(id, ts).catch((err) => console.warn("registerUser failed:", err));
    return res.json({ ok: true, item });
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") {
      return res.status(409).json({ error: "Profile already exists", code: "PROFILE_EXISTS" });
    }
    console.error("POST /api/user error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.put("/api/user/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const updates = req.body?.updates;

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!updates || typeof updates !== "object") {
    return res.status(400).json({ error: "Missing updates object" });
  }

  try {
    const expr = [];
    const names = {};
    const values = {};
    const merged = { ...updates, UpdatedAt: nowIso() };

    // Follow lists change only through the follow routes, which keep both
    // sides in sync and respect private accounts.
    for (const field of FOLLOW_LIST_FIELDS) delete merged[field];
    delete merged.FollowingCount;
    delete merged.FollowerCount;
    delete merged.Viewer;
    delete merged.FollowRev;

    // Billing and import allowance are the server's to set (admin or a
    // payment webhook), never the user's own profile save.
    if (!req.auth?.isAdmin) {
      for (const field of SERVER_OWNED_PROFILE_FIELDS) delete merged[field];
      if (merged.Settings && typeof merged.Settings === "object") {
        merged.Settings = { ...merged.Settings };
        for (const field of SERVER_OWNED_PROFILE_FIELDS) delete merged.Settings[field];
      }
    }

    // Saving marks the map as the user's own choice (see PRIVACY_VERSION).
    if ("Privacy" in merged) {
      merged.Privacy = normalizePrivacy({ ...(merged.Privacy || {}), Version: PRIVACY_VERSION });
    }
    if ("PrivateAccount" in merged) merged.PrivateAccount = merged.PrivateAccount === true;

    if (merged.TagOptions && !merged.TagConfig) {
      merged.TagConfig = buildDefaultTagConfig(merged.TagOptions);
    }

    for (const [k, v] of Object.entries(merged)) {
      if (k === "PK" || k === "SK") continue;
      if (typeof v === "undefined") continue;
      names[`#${k}`] = k;
      values[`:${k}`] = v;
      expr.push(`#${k} = :${k}`);
    }

    if (!expr.length) return res.json({ ok: true, item: null });

    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
        UpdateExpression: `SET ${expr.join(", ")}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      })
    );

    // Turning a private account public approves everyone who was waiting.
    if (merged.PrivateAccount === false) {
      await acceptAllFollowRequests(userID);
    }

    const out = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
      })
    );

    return res.json({ ok: true, item: out.Item || null });
  } catch (e) {
    console.error("PUT /api/user error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- FOLLOWS --------------------
// Friends = who the user follows, Followers = who follows them,
// FollowRequests = pending followers of a private account. A mutual follow is
// a friend. See server/lib/visibility.js.
const FOLLOW_LIST_FIELDS = ["Friends", "Followers", "FollowRequests"];
const SERVER_OWNED_PROFILE_FIELDS = [
  "IsPaid",
  "isPaid",
  "ImportSolveTier",
  "importSolveTier",
  "ImportSolveLimit",
  "importSolveLimit",
  "ImportSolveCount",
  "importSolveCount",
];

async function setProfileFields(userID, fields, { expectedFollowRev = null } = {}) {
  const names = {};
  const values = { ":u": nowIso() };
  const expr = ["#UpdatedAt = :u"];
  names["#UpdatedAt"] = "UpdatedAt";
  for (const [k, v] of Object.entries(fields)) {
    names[`#${k}`] = k;
    values[`:${k}`] = v;
    expr.push(`#${k} = :${k}`);
  }
  let condition = "attribute_exists(PK)";
  if (expectedFollowRev !== null) {
    names["#FollowRev"] = "FollowRev";
    values[":nextFollowRev"] = expectedFollowRev + 1;
    expr.push("#FollowRev = :nextFollowRev");
    if (expectedFollowRev > 0) {
      values[":followRev"] = expectedFollowRev;
      condition += " AND #FollowRev = :followRev";
    } else {
      condition += " AND attribute_not_exists(#FollowRev)";
    }
  }
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userID}`, SK: "PROFILE" },
      UpdateExpression: `SET ${expr.join(", ")}`,
      ConditionExpression: condition,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    })
  );
}

// Follow lists are arrays on the profile, so changing one is a read, an edit
// and a write. Two people following the same account at once used to wipe
// each other out. This rereads and retries when FollowRev moved under us.
// mutate(profile) returns the fields to set, or null for "nothing to do".
const FOLLOW_WRITE_ATTEMPTS = 8;
async function mutateFollowLists(userID, mutate) {
  for (let attempt = 1; ; attempt += 1) {
    const profile = await getUserProfile(userID);
    if (!profile) return null;
    const fields = mutate(profile);
    if (!fields || !Object.keys(fields).length) return profile;
    try {
      await setProfileFields(userID, fields, {
        expectedFollowRev: Math.max(0, Number(profile.FollowRev) || 0),
      });
      return { ...profile, ...fields };
    } catch (e) {
      if (e?.name !== "ConditionalCheckFailedException" || attempt >= FOLLOW_WRITE_ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, 10 + Math.random() * 40 * attempt));
    }
  }
}

function withID(list, id) {
  return list.includes(id) ? list : [...list, id];
}

function withoutID(list, id) {
  return list.filter((x) => x !== id);
}

function listChanged(before, after) {
  return before.length !== after.length || before.some((id, i) => id !== after[i]);
}

// Set fields only when one of the lists actually changes.
function changedListFields(profile, next) {
  const fields = {};
  for (const [key, list] of Object.entries(next)) {
    const before = key === "StatsAllowedFriends" ? cleanIDList(profile[key]) : FOLLOW_LIST_GETTERS[key](profile);
    if (listChanged(before, list(before))) fields[key] = list(before);
  }
  return Object.keys(fields).length ? fields : null;
}

const FOLLOW_LIST_GETTERS = {
  Friends: (p) => getFollowing(p),
  Followers: (p) => getFollowers(p),
  FollowRequests: (p) => getFollowRequests(p),
};

// follower starts following owner.
async function linkFollow(followerID, ownerID) {
  await mutateFollowLists(followerID, (p) =>
    changedListFields(p, { Friends: (l) => withID(l, ownerID) })
  );
  await mutateFollowLists(ownerID, (p) =>
    changedListFields(p, {
      Followers: (l) => withID(l, followerID),
      FollowRequests: (l) => withoutID(l, followerID),
    })
  );
}

// follower stops following owner, from either side.
async function unlinkFollow(followerID, ownerID) {
  await mutateFollowLists(followerID, (p) =>
    changedListFields(p, {
      Friends: (l) => withoutID(l, ownerID),
      StatsAllowedFriends: (l) => withoutID(l, ownerID),
    })
  );
  await mutateFollowLists(ownerID, (p) =>
    changedListFields(p, {
      Followers: (l) => withoutID(l, followerID),
      FollowRequests: (l) => withoutID(l, followerID),
    })
  );
}

async function acceptAllFollowRequests(ownerID) {
  const owner = await getUserProfile(ownerID);
  const pending = getFollowRequests(owner);
  if (!pending.length) return;

  for (const requesterID of pending) {
    await linkFollow(requesterID, ownerID);
  }
}

function followStateFor(viewerID, ownerProfile, viewerProfile) {
  const access = buildViewerAccess(viewerID, ownerProfile, viewerProfile);
  if (access.relationship === "friend") return "friends";
  if (access.relationship === "follower") return "following";
  if (access.followRequested) return "requested";
  return "none";
}

// Follow, or request to follow a private account.
app.post("/api/follow/:targetID", async (req, res) => {
  if (!requirePkSk(res)) return;
  const viewerID = String(req.auth?.userID || "").trim();
  const targetID = String(req.params.targetID || "").trim();
  if (!targetID) return res.status(400).json({ error: "Missing targetID" });
  if (targetID === viewerID) return res.status(400).json({ error: "You can't follow yourself" });

  try {
    const [viewer, target] = await Promise.all([getUserProfile(viewerID), getUserProfile(targetID)]);
    if (!viewer || !target) return res.status(404).json({ error: "User not found" });

    if (!getFollowing(viewer).includes(targetID)) {
      if (target.PrivateAccount === true) {
        await mutateFollowLists(targetID, (p) =>
          getFollowers(p).includes(viewerID)
            ? null
            : changedListFields(p, { FollowRequests: (l) => withID(l, viewerID) })
        );
      } else {
        await linkFollow(viewerID, targetID);
      }
    }

    const [nextViewer, nextTarget] = await Promise.all([getUserProfile(viewerID), getUserProfile(targetID)]);
    return res.json({
      ok: true,
      state: followStateFor(viewerID, nextTarget, nextViewer),
      user: nextViewer,
    });
  } catch (e) {
    console.error("POST /api/follow error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Unfollow, or cancel a pending request. Also drops the viewer's stats grant
// to the target, matching what unfriending did before follows existed.
app.delete("/api/follow/:targetID", async (req, res) => {
  if (!requirePkSk(res)) return;
  const viewerID = String(req.auth?.userID || "").trim();
  const targetID = String(req.params.targetID || "").trim();
  if (!targetID) return res.status(400).json({ error: "Missing targetID" });

  try {
    const viewer = await getUserProfile(viewerID);
    if (!viewer) return res.status(404).json({ error: "User not found" });

    await unlinkFollow(viewerID, targetID);

    const nextViewer = await getUserProfile(viewerID);
    return res.json({ ok: true, state: "none", user: nextViewer });
  } catch (e) {
    console.error("DELETE /api/follow error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Owner approves or declines a pending follow request.
app.post("/api/followRequests/:userID/:requesterID/:decision", async (req, res) => {
  if (!requirePkSk(res)) return;
  const ownerID = String(req.params.userID || "").trim();
  const requesterID = String(req.params.requesterID || "").trim();
  const decision = String(req.params.decision || "").trim();
  if (!["accept", "decline"].includes(decision)) {
    return res.status(400).json({ error: "Decision must be accept or decline" });
  }

  try {
    const owner = await getUserProfile(ownerID);
    if (!owner) return res.status(404).json({ error: "User not found" });
    if (!getFollowRequests(owner).includes(requesterID)) {
      return res.status(404).json({ error: "No pending request from that user" });
    }

    const requester = decision === "accept" ? await getUserProfile(requesterID) : null;
    if (requester) {
      await linkFollow(requesterID, ownerID);
    } else {
      await mutateFollowLists(ownerID, (p) =>
        changedListFields(p, { FollowRequests: (l) => withoutID(l, requesterID) })
      );
    }

    return res.json({ ok: true, user: await getUserProfile(ownerID) });
  } catch (e) {
    console.error("POST /api/followRequests error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Owner removes someone from their followers.
app.delete("/api/followers/:userID/:followerID", async (req, res) => {
  if (!requirePkSk(res)) return;
  const ownerID = String(req.params.userID || "").trim();
  const followerID = String(req.params.followerID || "").trim();

  try {
    const owner = await getUserProfile(ownerID);
    if (!owner) return res.status(404).json({ error: "User not found" });

    await unlinkFollow(followerID, ownerID);
    return res.json({ ok: true, user: await getUserProfile(ownerID) });
  } catch (e) {
    console.error("DELETE /api/followers error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- SESSIONS --------------------
app.get("/api/sessions/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  try {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "SESSION#",
        },
      })
    );

    const sessionItems = out.Items || [];

    if (sessionItems.length === 0) {
      return res.json({ ok: true, items: [] });
    }

    const statsKeys = sessionItems
      .filter((s) => s?.Event && s?.SessionID)
      .map((s) => ({
        PK: `USER#${userID}`,
        SK: `SESSIONSTATS#${String(s.Event).toUpperCase()}#${String(s.SessionID || "main")}`,
      }));

    const statsItems = await batchGetItems(statsKeys);
    const statsMap = new Map(
      (statsItems || []).map((item) => [`${item.Event}#${item.SessionID}`, item])
    );

    const enriched = sessionItems.map((session) => {
      const ev = String(session.Event || "").toUpperCase();
      const sid = String(session.SessionID || "main");
      const stats = statsMap.get(`${ev}#${sid}`) || null;

      return {
        ...session,
        Stats: stats,
      };
    });

    enriched.sort((a, b) => {
      const evCmp = String(a.Event || "").localeCompare(String(b.Event || ""));
      if (evCmp !== 0) return evCmp;

      if (a.SessionID === "main") return -1;
      if (b.SessionID === "main") return 1;

      return String(a.SessionName || a.SessionID || "").localeCompare(
        String(b.SessionName || b.SessionID || "")
      );
    });

    return res.json({ ok: true, items: enriched });
  } catch (e) {
    console.error("GET /api/sessions error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.post("/api/session", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const { userID, event, sessionID, sessionName, opts } = req.body || {};
    const id = String(userID || "").trim();
    const ev = normalizeEvent(event);
    const sid = normalizeSessionID(sessionID);
    const name = String(sessionName || "").trim();

    if (!id) return res.status(400).json({ error: "Missing userID" });
    if (!ev) return res.status(400).json({ error: "Missing event" });
    if (!sid) return res.status(400).json({ error: "Missing sessionID" });
    if (!name) return res.status(400).json({ error: "Missing sessionName" });

    const ts = nowIso();

    const item = {
      PK: `USER#${id}`,
      SK: `SESSION#${ev}#${sid}`,
      ItemType: "SESSION",
      Event: ev,
      SessionID: sid,
      SessionName: name,
      CreatedAt: ts,
      UpdatedAt: ts,
    };

    if (opts?.sessionType === "RELAY") {
      item.SessionType = "RELAY";
      item.RelayLegs = Array.isArray(opts.relayLegs) ? opts.relayLegs : [];
    }

    await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));

    const statsItem = await ensureSessionStatsExists(id, ev, sid);

    return res.json({
      ok: true,
      item: {
        ...item,
        Stats: statsItem,
      },
    });
  } catch (e) {
    console.error("POST /api/session error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Rename only touches SessionName; SessionID (and every solve keyed by it) stays put.
app.put("/api/session/:userID/:event/:sessionID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.params.event);
  const sessionID = normalizeSessionID(req.params.sessionID || "main");
  const name = String(req.body?.sessionName || "").trim();

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });
  if (!sessionID) return res.status(400).json({ error: "Missing sessionID" });
  if (!name) return res.status(400).json({ error: "Missing sessionName" });
  if (name.length > 80) return res.status(400).json({ error: "Session name too long" });

  try {
    const out = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `SESSION#${event}#${sessionID}` },
        UpdateExpression: "SET SessionName = :name, UpdatedAt = :ts",
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeValues: { ":name": name, ":ts": nowIso() },
        ReturnValues: "ALL_NEW",
      })
    );
    return res.json({ ok: true, item: out.Attributes });
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") {
      return res.status(404).json({ error: "Session not found" });
    }
    console.error("PUT /api/session error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.delete("/api/session/:userID/:event/:sessionID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.params.event);
  const sessionID = normalizeSessionID(req.params.sessionID || "main");

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });
  if (!sessionID) return res.status(400).json({ error: "Missing sessionID" });

  try {
    const isMainSession = sessionID === "main";
    // Any non-core event can be removed whole, including orphans whose
    // CUSTOMEVENT record is missing (sessions/solves left under an event id
    // that was never registered as a custom event).
    const deleteWholeEvent = isMainSession && !isCoreEvent(event);

    if (isMainSession && isCoreEvent(event)) {
      return res.status(403).json({ error: "Main session for core events cannot be deleted." });
    }

    const sessionItem = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `SESSION#${event}#${sessionID}` },
        ConsistentRead: true,
      })
    );

    if (!deleteWholeEvent && !sessionItem.Item) {
      return res.json({ ok: true, skipped: true, deletedEvent: false });
    }

    const solves = deleteWholeEvent
      ? await getAllSolvesForEvent(userID, event)
      : await getAllSolvesForSession(userID, event, sessionID);

    for (const solve of solves) {
      await deleteSolveAndTagItems(ddb, TABLE, solve);
    }

    if (deleteWholeEvent) {
      await deleteEventScopedItems(userID, event);
      if (solves.length) {
        // The all-events day buckets still count the removed solves.
        const timeZone = await getUserDayBucketTimeZone(userID);
        const dayKeys = new Set(
          solves.map((solve) => getDayKey(solve?.CreatedAt, { timeZone })).filter(Boolean)
        );
        runInBackground(`sessionDelete:eventCleanup:${userID}:${event}`, () =>
          Promise.all(Array.from(dayKeys).map((dayKey) => recomputeAllEventsDayBucket(userID, dayKey)))
        );
      }
    } else if (solves.length === 0) {
      await deleteItemsByKey([
        { PK: `USER#${userID}`, SK: `SESSION#${event}#${sessionID}` },
        { PK: `USER#${userID}`, SK: `SESSIONSTATS#${event}#${sessionID}` },
      ]);
    } else {
      const sessionTagStatsItems = await queryUserItemsByPrefix(
        userID,
        `TAGSTATS#${event}#${sessionID}#`
      );

      const deleteRequests = [];
      const affectedEventTagScopes = new Map();
      const affectedDayKeys = new Set();
      const dayBucketTimeZone = await getUserDayBucketTimeZone(userID);

      for (const solve of solves) {
        deleteRequests.push({
          DeleteRequest: {
            Key: { PK: solve.PK, SK: solve.SK },
          },
        });

        for (const tagItem of buildSolveTagItems(solve)) {
          deleteRequests.push({
            DeleteRequest: {
              Key: { PK: tagItem.PK, SK: tagItem.SK },
            },
          });
        }

        for (const rankItem of buildSingleRankItemsForSolve(userID, solve)) {
          deleteRequests.push({
            DeleteRequest: {
              Key: { PK: rankItem.PK, SK: rankItem.SK },
            },
          });
        }

        for (const pair of getSolveTagPairsFromItem(solve)) {
          const tagKey = String(pair?.key || "").trim();
          const tagValue = String(pair?.value || "").trim();
          if (!tagKey || !tagValue) continue;
          affectedEventTagScopes.set(`${tagKey}|${tagValue}`, { tagKey, tagValue });
        }

        const dayKey = getDayKey(solve?.CreatedAt, { timeZone: dayBucketTimeZone });
        if (dayKey) affectedDayKeys.add(dayKey);
      }

      const topTimesItems = await queryUserItemsByPrefix(userID, topTimesPrefix({ event, sessionID }));
      for (const item of [...sessionTagStatsItems, ...topTimesItems]) {
        deleteRequests.push({
          DeleteRequest: {
            Key: { PK: item.PK, SK: item.SK },
          },
        });
      }

      deleteRequests.push(
        {
          DeleteRequest: {
            Key: { PK: `USER#${userID}`, SK: `SESSION#${event}#${sessionID}` },
          },
        },
        {
          DeleteRequest: {
            Key: { PK: `USER#${userID}`, SK: `SESSIONSTATS#${event}#${sessionID}` },
          },
        }
      );

      await batchWriteRequestsWithRetry(deleteRequests);

      runInBackground(`sessionDelete:cleanup:${userID}:${event}:${sessionID}`, () =>
        Promise.all([
          recomputeEventStats(ddb, TABLE, userID, event),
          markTagStatsScopesDirty(
            userID,
            new Map(
              Array.from(affectedEventTagScopes.values()).map(({ tagKey, tagValue }) => [
                `${event}|${tagKey}|${tagValue}`,
                { event, sessionID: null, tagKey, tagValue },
              ])
            )
          ),
          ...Array.from(affectedDayKeys).flatMap((dayKey) => [
            recomputeEventDayBucket(userID, event, dayKey, { mainOnly: false }),
            recomputeEventDayBucket(userID, event, dayKey, { mainOnly: true }),
            recomputeAllEventsDayBucket(userID, dayKey),
          ]),
        ])
      );
    }

    return res.json({
      ok: true,
      deletedEvent: deleteWholeEvent,
      deletedSessionID: sessionID,
      deletedSolveCount: solves.length,
    });
  } catch (e) {
    console.error("DELETE /api/session error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- SESSIONSTATS --------------------
app.get("/api/sessionStats/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const sessionID = normalizeSessionID(req.query?.sessionID || "main");

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  try {
    const shouldRepairTopSinglesOnRead =
      String(req.query?.repairTopSingles || "false").toLowerCase() === "true";
    const out = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `SESSIONSTATS#${event}#${sessionID}` },
        ConsistentRead: true,
      })
    );
    let item = out.Item || null;
    const needsRecompute =
      !!item && (!hasCurrentStrictWindowVersion(item) || !hasCachedWorstMetrics(item));
    const needsTopSinglesRepair =
      !!item &&
      Number(item.SolveCountIncluded || 0) > 0 &&
      (!Number.isFinite(Number(item.BestSingleMs)) ||
        !Array.isArray(item.TopSingles10) ||
        item.TopSingles10.length === 0);

    if (item && needsTopSinglesRepair && shouldRepairTopSinglesOnRead) {
      const topSingles = await getTopSinglesForScope({
        userID,
        event,
        sessionID,
        limit: 10,
      });
      if (topSingles.length > 0) {
        const next = { ...item, UpdatedAt: nowIso() };
        applyTopSinglesToStats(next, topSingles);
        await ddb.send(new PutCommand({ TableName: TABLE, Item: next }));
        item = next;
      }
    }

    if (item) {
      item = {
        ...item,
        NeedsRecompute: needsRecompute,
        NeedsTopSinglesRepair: needsTopSinglesRepair,
      };
    }

    return res.json({ ok: true, item });
  } catch (e) {
    console.error("GET /api/sessionStats error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- EVENTSTATS --------------------
app.get("/api/eventStats/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  try {
    const shouldRepairTopSinglesOnRead =
      String(req.query?.repairTopSingles || "false").toLowerCase() === "true";
    const out = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `EVENTSTATS#${event}` },
        ConsistentRead: true,
      })
    );
    let item = out.Item || null;
    const needsRecompute =
      !!item && (!hasCurrentStrictWindowVersion(item) || !hasCachedWorstMetrics(item));
    const needsTopSinglesRepair =
      !!item &&
      Number(item.SolveCountIncluded || 0) > 0 &&
      (!Number.isFinite(Number(item.BestSingleMs)) ||
        !Array.isArray(item.TopSingles10) ||
        item.TopSingles10.length === 0);

    if (item && needsTopSinglesRepair && shouldRepairTopSinglesOnRead) {
      const topSingles = await getTopSinglesForScope({
        userID,
        event,
        sessionID: null,
        limit: 10,
      });
      if (topSingles.length > 0) {
        const next = { ...item, UpdatedAt: nowIso() };
        applyTopSinglesToStats(next, topSingles);
        await ddb.send(new PutCommand({ TableName: TABLE, Item: next }));
        item = next;
      }
    }

    if (item) {
      item = {
        ...item,
        NeedsRecompute: needsRecompute,
        NeedsTopSinglesRepair: needsTopSinglesRepair,
      };
    }

    return res.json({ ok: true, item });
  } catch (e) {
    console.error("GET /api/eventStats error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- TAGSTATS --------------------
app.get("/api/tagStats/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const sessionIDRaw = String(req.query?.sessionID || "").trim();
  const tagKey = String(req.query?.tagKey || "").trim();
  const tagValue = String(req.query?.tagValue || "").trim();
  const sessionID = sessionIDRaw ? normalizeSessionID(sessionIDRaw) : null;

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });
  if (!tagKey) return res.status(400).json({ error: "Missing tagKey" });
  if (!tagValue) return res.status(400).json({ error: "Missing tagValue" });

  try {
    const statsKey = buildTagStatsSK(event, sessionID, tagKey, tagValue);
    const dirtyKey = buildTagStatsDirtySK(event, sessionID, tagKey, tagValue);
    const out = await ddb.send(
      new BatchGetCommand({
        RequestItems: {
          [TABLE]: {
            Keys: [
              { PK: `USER#${userID}`, SK: statsKey },
              { PK: `USER#${userID}`, SK: dirtyKey },
            ],
            ConsistentRead: true,
          },
        },
      })
    );

    const items = out?.Responses?.[TABLE] || [];
    let item = items.find((entry) => String(entry?.SK || "") === statsKey) || null;
    const dirtyItem = items.find((entry) => String(entry?.SK || "") === dirtyKey) || null;

    if (!item || dirtyItem || item?.stale === true || !hasCurrentStrictWindowVersion(item)) {
      item = await recomputeTagStats(ddb, TABLE, userID, event, sessionID, tagKey, tagValue);
      if (dirtyItem) {
        await clearTagStatsScopeDirty({ userID, event, sessionID, tagKey, tagValue });
      }
    }

    return res.json({ ok: true, item });
  } catch (e) {
    console.error("GET /api/tagStats error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

const tagStatsListRefreshesInFlight = new Set();

// Every tag's all-time totals for one event (optionally one session), so the
// stats overview can draw the tag breakdown without loading raw solves.
// Rebuilding an out-of-date scope rescans every solve carrying that tag, so the
// stored records are returned as they are and the rebuilds run afterwards.
app.get("/api/tagStatsList/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const sessionIDRaw = String(req.query?.sessionID || "").trim();
  const sessionID = sessionIDRaw ? normalizeSessionID(sessionIDRaw) : null;

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  // Event-level keys share their prefix with every session-level key, so the
  // scope is confirmed on the item itself.
  const scopeSuffix = sessionID ? `${event}#${sessionID}#` : `${event}#`;
  const inScope = (item) =>
    ALLOWED_TAG_KEYS.has(String(item?.TagKey || "")) &&
    (sessionID ? String(item?.SessionID || "") === sessionID : !item?.SessionID);
  const scopeId = (item) => `${item?.TagKey}#${item?.TagValueNorm}`;

  try {
    const [statsItems, dirtyItems] = await Promise.all([
      queryUserItemsByPrefix(userID, `TAGSTATS#${scopeSuffix}`),
      queryUserItemsByPrefix(userID, `TAGSTATSDIRTY#${scopeSuffix}`),
    ]);

    const byScope = new Map(statsItems.filter(inScope).map((item) => [scopeId(item), item]));
    const refreshScopes = new Map(dirtyItems.filter(inScope).map((item) => [scopeId(item), item]));
    for (const [id, item] of byScope) {
      if (item?.stale === true) refreshScopes.set(id, item);
    }

    const refreshKey = `${userID}|${scopeSuffix}`;
    if (refreshScopes.size > 0 && !tagStatsListRefreshesInFlight.has(refreshKey)) {
      tagStatsListRefreshesInFlight.add(refreshKey);
      runInBackground(`tagStatsList:${refreshKey}`, async () => {
        try {
          for (const scope of refreshScopes.values()) {
            await recomputeTagStats(
              ddb,
              TABLE,
              userID,
              event,
              sessionID,
              scope.TagKey,
              scope.TagValue
            );
            await clearTagStatsScopeDirty({
              userID,
              event,
              sessionID,
              tagKey: scope.TagKey,
              tagValue: scope.TagValue,
            });
          }
        } finally {
          tagStatsListRefreshesInFlight.delete(refreshKey);
        }
      });
    }

    const items = Array.from(byScope.values())
      .filter((item) => Number(item?.SolveCountTotal || 0) > 0)
      .map((item) => ({
        TagKey: item.TagKey,
        TagValue: item.TagValue,
        SolveCountTotal: Number(item.SolveCountTotal || 0),
        SolveCountIncluded: Number(item.SolveCountIncluded || 0),
        DNFCount: Number(item.DNFCount || 0),
        SumFinalTimeMs: Number(item.SumFinalTimeMs || 0),
        BestSingleMs: item.BestSingleMs ?? null,
        WorstSingleMs: item.WorstSingleMs ?? null,
      }));

    return res.json({ ok: true, items, refreshing: refreshScopes.size });
  } catch (e) {
    console.error("GET /api/tagStatsList error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/tagValues/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const sessionIDRaw = String(req.query?.sessionID || "").trim();
  const sessionID = sessionIDRaw ? normalizeSessionID(sessionIDRaw) : "";

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  const valuesByField = Object.fromEntries(
    Array.from(ALLOWED_TAG_KEYS).map((field) => [field, new Set()])
  );

  try {
    const profileOut = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
        ConsistentRead: true,
      })
    );
    const tagCatalog =
      profileOut.Item?.TagCatalog && typeof profileOut.Item.TagCatalog === "object"
        ? profileOut.Item.TagCatalog
        : {};
    const globalCatalog =
      tagCatalog.Global && typeof tagCatalog.Global === "object" ? tagCatalog.Global : {};
    const byEventCatalog =
      tagCatalog.ByEvent && typeof tagCatalog.ByEvent === "object" ? tagCatalog.ByEvent : {};

    for (const field of ALLOWED_TAG_KEYS) {
      for (const value of Array.isArray(globalCatalog?.[field]) ? globalCatalog[field] : []) {
        const clean = String(value || "").trim();
        if (clean) valuesByField[field].add(clean);
      }
    }

    for (const eventKey of getTagScopeEventCandidates(event)) {
      const scoped = byEventCatalog?.[eventKey];
      if (!scoped || typeof scoped !== "object") continue;

      for (const field of ALLOWED_TAG_KEYS) {
        for (const value of Array.isArray(scoped?.[field]) ? scoped[field] : []) {
          const clean = String(value || "").trim();
          if (clean) valuesByField[field].add(clean);
        }
      }
    }

    const resolvedValuesByField = Object.fromEntries(
      Object.entries(valuesByField).map(([field, values]) => [
        field,
        Array.from(values).sort((a, b) => a.localeCompare(b)),
      ])
    );

    console.log("GET /api/tagValues", {
      userID,
      event,
      sessionID: sessionID || null,
      counts: Object.fromEntries(
        Object.entries(resolvedValuesByField).map(([field, values]) => [field, values.length])
      ),
      cubeModels: resolvedValuesByField.CubeModel || [],
    });

    return res.json({
      ok: true,
      valuesByField: resolvedValuesByField,
    });
  } catch (e) {
    console.error("GET /api/tagValues error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- SOLVES --------------------
app.get("/api/solves/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const sessionID = normalizeSessionID(req.query?.sessionID || "main");
  const limit = Math.max(1, Math.min(2000, Number(req.query?.limit || 200)));
  const cursorRaw = req.query?.cursor ? String(req.query.cursor) : null;
  const startDay = String(req.query?.startDay || "").trim();
  const endDay = String(req.query?.endDay || "").trim();
  const requestedTimeZone = String(req.query?.timeZone || "").trim();

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  let cursor = undefined;
  if (cursorRaw) {
    try {
      cursor = JSON.parse(decodeURIComponent(cursorRaw));
    } catch {
      cursor = undefined;
    }
  }

  try {
    const fallbackTimeZone = await getUserDayBucketTimeZone(userID);
    const { timeZone, startIso, endExclusiveIso } = getCreatedAtRangeForLocalDays({
      startDay,
      endDay,
      timeZone: requestedTimeZone || fallbackTimeZone,
    });

    let keyConditionExpression = "GSI1PK = :pk";
    const expressionAttributeValues = {
      ":pk": `SESSION#${userID}#${event}#${sessionID}`,
    };

    if (startIso && endExclusiveIso) {
      keyConditionExpression += " AND GSI1SK BETWEEN :startSk AND :endSk";
      expressionAttributeValues[":startSk"] = startIso;
      expressionAttributeValues[":endSk"] = endExclusiveIso;
    } else if (startIso) {
      keyConditionExpression += " AND GSI1SK >= :startSk";
      expressionAttributeValues[":startSk"] = startIso;
    } else if (endExclusiveIso) {
      keyConditionExpression += " AND GSI1SK <= :endSk";
      expressionAttributeValues[":endSk"] = endExclusiveIso;
    }

    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: "GSI1",
        KeyConditionExpression: keyConditionExpression,
        ExpressionAttributeValues: expressionAttributeValues,
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: cursor,
      })
    );

    return res.json({
      ok: true,
      items: out.Items || [],
      lastKey: out.LastEvaluatedKey || null,
      timeZone,
    });
  } catch (e) {
    console.error("GET /api/solves error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/solvesLastN/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const rawSessionID = String(req.query?.sessionID || "").trim();
  const sessionID = rawSessionID ? normalizeSessionID(rawSessionID) : null;
  const n = Math.max(1, Math.min(5000, Number(req.query?.n || 100)));

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  try {
    const out = await ddb.send(
      new QueryCommand(
        sessionID
          ? {
              TableName: TABLE,
              IndexName: "GSI1",
              KeyConditionExpression: "GSI1PK = :pk",
              ExpressionAttributeValues: {
                ":pk": `SESSION#${userID}#${event}#${sessionID}`,
              },
              ScanIndexForward: false,
              Limit: n,
            }
          : {
              TableName: TABLE,
              IndexName: "GSI2",
              KeyConditionExpression: "GSI2PK = :pk",
              ExpressionAttributeValues: {
                ":pk": `EVENT#${userID}#${event}`,
              },
              ScanIndexForward: false,
              Limit: n,
            }
      )
    );

    return res.json({ ok: true, items: out.Items || [] });
  } catch (e) {
    console.error("GET /api/solvesLastN error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Solves across any set of events and sessions, newest first. Filtered reads
// page through DynamoDB until `limit` matches or SCOPED_SOLVES_PAGE_CAP pages;
// lastKey (null when done) continues from the last item returned.
const SCOPED_SOLVES_PAGE_CAP = 25;

app.get("/api/solvesScoped/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const limit = Math.max(1, Math.min(5000, Number(req.query?.limit || 100) || 100));
  const cursorRaw = req.query?.cursor ? String(req.query.cursor) : null;
  const startDay = String(req.query?.startDay || "").trim();
  const endDay = String(req.query?.endDay || "").trim();
  const requestedTimeZone = String(req.query?.timeZone || "").trim();

  if (!userID) return res.status(400).json({ error: "Missing userID" });

  let cursor = undefined;
  if (cursorRaw) {
    try {
      cursor = JSON.parse(decodeURIComponent(cursorRaw));
    } catch {
      cursor = undefined;
    }
  }

  try {
    const fallbackTimeZone = await getUserDayBucketTimeZone(userID);
    const { timeZone, startIso, endExclusiveIso } = getCreatedAtRangeForLocalDays({
      startDay,
      endDay,
      timeZone: requestedTimeZone || fallbackTimeZone,
    });

    const query = buildScopedSolvesQuery({
      userID,
      events: req.query?.events,
      pairs: req.query?.pairs,
      sessions: req.query?.sessions,
      startIso,
      endExclusiveIso,
    });

    const items = [];
    let lastKey = cursor || null;
    let pages = 0;

    do {
      const remaining = limit - items.length;
      const out = await ddb.send(
        new QueryCommand({
          TableName: TABLE,
          ...(query.indexName ? { IndexName: query.indexName } : {}),
          KeyConditionExpression: query.keyConditionExpression,
          ...(query.filterExpression ? { FilterExpression: query.filterExpression } : {}),
          ...(Object.keys(query.names).length ? { ExpressionAttributeNames: query.names } : {}),
          ExpressionAttributeValues: query.values,
          ScanIndexForward: false,
          // Filtered reads drop items after Limit applies, so read wider, and wider
          // again each time a sparse filter comes up short.
          Limit: query.filterExpression ? Math.min(1000, Math.max(200, remaining * 2) * 2 ** pages) : remaining,
          ExclusiveStartKey: lastKey || undefined,
        })
      );
      pages += 1;

      const pageItems = out.Items || [];
      if (pageItems.length > remaining) {
        items.push(...pageItems.slice(0, remaining));
        lastKey = buildResumeKey(items[items.length - 1], query.indexName);
        break;
      }
      items.push(...pageItems);
      lastKey = out.LastEvaluatedKey || null;
    } while (lastKey && items.length < limit && pages < SCOPED_SOLVES_PAGE_CAP);

    return res.json({ ok: true, items, lastKey, timeZone });
  } catch (e) {
    console.error("GET /api/solvesScoped error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/solveWindow/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const rawSessionID = String(req.query?.sessionID || "").trim();
  const hasSessionScope = rawSessionID !== "";
  const sessionID = hasSessionScope ? normalizeSessionID(rawSessionID) : "";
  const startSolveRef = String(req.query?.startSolveRef || "").trim();
  const n = Math.max(1, Math.min(1000, Number(req.query?.n || 5)));

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });
  if (!startSolveRef) return res.status(400).json({ error: "Missing startSolveRef" });

  const parsed = parseSolveSK(startSolveRef);
  const createdAt = String(parsed?.createdAt || "").trim();
  const solveID = String(parsed?.solveID || "").trim();

  if (!createdAt || !solveID) {
    return res.status(400).json({ error: "Invalid startSolveRef" });
  }

  try {
    const indexName = hasSessionScope ? "GSI1" : "GSI2";
    const keyConditionExpression = `${indexName}PK = :pk AND ${indexName}SK >= :start`;
    const scopePk = hasSessionScope
      ? `SESSION#${userID}#${event}#${sessionID}`
      : `EVENT#${userID}#${event}`;
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: indexName,
        KeyConditionExpression: keyConditionExpression,
        ExpressionAttributeValues: {
          ":pk": scopePk,
          // GSI2SK has the session between the date and the id, so event scope can
          // only seek to the date. Solves sharing it (WCA imports) are skipped below.
          ":start": hasSessionScope ? `${createdAt}#${solveID}` : `${createdAt}#`,
        },
        ScanIndexForward: true,
        Limit: hasSessionScope ? n : n + 25,
      })
    );

    const items = out.Items || [];
    const startIndex = Math.max(0, items.findIndex((item) => item?.SK === startSolveRef));
    return res.json({ ok: true, items: items.slice(startIndex, startIndex + n) });
  } catch (e) {
    console.error("GET /api/solveWindow error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- TOP RESULTS --------------------
const topResultsCache = createTopResultsCache();
const topResultsInFlight = new Map();

const TOP_TIMES_READ_RANGES = 24;
const TOP_TIMES_READ_CONCURRENCY = 4;
const topTimesSaving = new Set();

function topTimesPrefix({ event, sessionID }) {
  return sessionID ? `TOPTIMES#SESSION#${event}#${sessionID}#` : `TOPTIMES#EVENT#${event}#`;
}

// A big read makes dozens of requests; one dead connection shouldn't hang or fail it all.
async function sendWithStallRetry(command, { timeoutMs = 8000, attempts = 3 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await ddb.send(command, { abortSignal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const dropped = ["AbortError", "TimeoutError"].includes(err?.name) || err?.code === "ECONNRESET";
      if (!dropped || attempt >= attempts) throw err;
      console.warn(`Solve read stalled (${err.name}); retrying`);
    }
  }
}

// Slim solves of a scope whose sort key matches `range`, oldest first.
async function readSlimSolves(scope, { from = null, to = null, at = null } = {}) {
  const parts = getScopeQueryParts(scope);
  const values = { ":pk": parts.pkValue };
  let condition = `${parts.pkAttr} = :pk`;
  if (at) {
    condition += ` AND ${parts.skAttr} = :at`;
    values[":at"] = at;
  } else if (from && to) {
    condition += ` AND ${parts.skAttr} BETWEEN :from AND :to`;
    values[":from"] = from;
    values[":to"] = to;
  } else if (from || to) {
    condition += from ? ` AND ${parts.skAttr} > :from` : ` AND ${parts.skAttr} < :to`;
    values[from ? ":from" : ":to"] = from || to;
  }

  const solves = [];
  let cursor;
  do {
    const out = await sendWithStallRetry(
      new QueryCommand({
        TableName: TABLE,
        IndexName: parts.indexName,
        KeyConditionExpression: condition,
        ExpressionAttributeValues: values,
        ProjectionExpression: `SK, ${parts.skAttr}, CreatedAt, SessionID, FinalTimeMs, RawTimeMs, Penalty, IsDNF`,
        ExclusiveStartKey: cursor,
      })
    );
    for (const item of out.Items || []) solves.push(toSlimSolve(item, parts.skAttr));
    cursor = out.LastEvaluatedKey;
  } while (cursor);
  return solves;
}

async function readAllSlimSolves(scope, stats) {
  const ranges = splitKeyRanges(stats?.FirstSolveAt, stats?.LastSolveAt, TOP_TIMES_READ_RANGES);
  const parts = new Array(ranges.length);
  await mapWithConcurrency(
    ranges.map((range, index) => ({ range, index })),
    TOP_TIMES_READ_CONCURRENCY,
    async ({ range, index }) => {
      parts[index] = await readSlimSolves(scope, range);
    }
  );
  return parts.flat();
}

// The saved copy brought up to `stats`, or null when it needs a full read.
async function refreshTopTimesSnapshot(scope, stats) {
  const key = (name) => ({ PK: `USER#${scope.userID}`, SK: `${topTimesPrefix(scope)}${name}` });
  const metaOut = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: key("META"), ConsistentRead: true })
  );
  const meta = metaOut.Item;
  const changedKeys = changedKeysSince(meta, stats);
  if (!changedKeys) return null;

  const chunks = await Promise.all(
    meta.Chunks.map((id) =>
      ddb.send(new GetCommand({ TableName: TABLE, Key: key(`CHUNK#${id}`) })).then((out) => out.Item?.Data)
    )
  );
  if (chunks.some((data) => !data)) return null;

  const { kept, reread, readAfter } = planRefresh(await unpackSolves(chunks), changedKeys);
  const [added, ...current] = await Promise.all([
    readSlimSolves(scope, { from: readAfter }),
    ...reread.map((at) => readSlimSolves(scope, { at })),
  ]);
  const solves = reread.length ? [...kept, ...current.flat()].sort(compareKeys) : kept;
  return {
    solves: solves.concat(added),
    needsSave: changedKeys.length >= RESAVE_AFTER_CHANGES || added.length >= RESAVE_AFTER_NEW_SOLVES,
  };
}

async function saveTopTimesSnapshot(scope, stats, solves) {
  const PK = `USER#${scope.userID}`;
  const prefix = topTimesPrefix(scope);
  const chunks = await packSolves(solves);
  const existing = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { PK, SK: `${prefix}META` }, ConsistentRead: true })
  );
  const kept = new Set(existing.Item?.Chunks || []);
  for (const { id, data } of chunks) {
    if (kept.has(id)) continue;
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { PK, SK: `${prefix}CHUNK#${id}`, ItemType: "TOPTIMESCHUNK", Data: data },
      })
    );
    // A partition takes about 1 MB of writes a second, and the user's own solves share it.
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  const ids = chunks.map(({ id }) => id);
  const replaced = await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        PK,
        SK: `${prefix}META`,
        ItemType: "TOPTIMES",
        Format: SNAPSHOT_FORMAT,
        Version: Number(stats.StatsVersion),
        Epoch: stats.SolveHistory?.epoch || null,
        Chunks: ids,
        SolveCount: solves.length,
        UpdatedAt: nowIso(),
      },
      ReturnValues: "ALL_OLD",
    })
  );
  const unused = (replaced.Attributes?.Chunks || []).filter((id) => !ids.includes(id));
  await deleteItemsByKey(unused.map((id) => ({ PK, SK: `${prefix}CHUNK#${id}` })));
}

function queueTopTimesSave(scope, stats, solves) {
  const prefix = `${scope.userID}|${topTimesPrefix(scope)}`;
  if (topTimesSaving.has(prefix)) return;
  topTimesSaving.add(prefix);
  runInBackground(`topTimesSave:${prefix}`, () =>
    saveTopTimesSnapshot(scope, stats, solves).finally(() => topTimesSaving.delete(prefix))
  );
}

async function buildTopResultsForScope(scope, stats) {
  const version = Number(stats?.StatsVersion);
  const total = Number(stats?.SolveCountTotal);
  // The index can trail a save by a moment, so nothing read right after one is kept.
  const settled =
    Number.isFinite(version) && Date.now() - new Date(stats?.UpdatedAt || 0).getTime() > 5000;

  const refreshed = await refreshTopTimesSnapshot(scope, stats);
  // A count that is off means the copy missed something, unless the index is just behind.
  const usable = refreshed && (!settled || refreshed.solves.length === total);
  const solves = usable ? refreshed.solves : (await readAllSlimSolves(scope, stats)).sort(compareKeys);

  const keep = settled && solves.length === total;
  if (keep && (!usable || refreshed.needsSave)) queueTopTimesSave(scope, stats, solves);
  return { results: await rankAllTopResults(solves), keep };
}

async function getRankedResultsForScope({ userID, event, sessionID, stats }) {
  const key = JSON.stringify([userID, event, sessionID]);
  const version = Number(stats?.StatsVersion);
  const cached = topResultsCache.get(key, version);
  if (cached) return cached;

  const flightKey = `${key}@${version}`;
  if (!topResultsInFlight.has(flightKey)) {
    const build = buildTopResultsForScope({ userID, event, sessionID }, stats)
      .then(({ results, keep }) => {
        if (keep) topResultsCache.set(key, version, results);
        return results;
      })
      .finally(() => topResultsInFlight.delete(flightKey));
    topResultsInFlight.set(flightKey, build);
  }
  return topResultsInFlight.get(flightKey);
}

async function getTopResultsStats({ userID, event, sessionID }) {
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: {
        PK: `USER#${userID}`,
        SK: sessionID ? `SESSIONSTATS#${event}#${sessionID}` : `EVENTSTATS#${event}`,
      },
      ConsistentRead: true,
    })
  );
  return out.Item || null;
}

// Cut points for coloring times against every solve: ?event=333[&sessionID=main]
app.get("/api/topResults/:userID/cutoffs", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const rawSessionID = String(req.query?.sessionID || "").trim();
  const sessionID = rawSessionID ? normalizeSessionID(rawSessionID) : "";

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });

  try {
    const stats = await getTopResultsStats({ userID, event, sessionID });
    const { cutoffs } = await getRankedResultsForScope({ userID, event, sessionID, stats });
    return res.json({ ok: true, cutoffs });
  } catch (e) {
    console.error("GET /api/topResults/cutoffs error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Best N singles or averages: ?event=333&kind=ao5&limit=25[&sessionID=main][&overlap=true]
app.get("/api/topResults/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const rawSessionID = String(req.query?.sessionID || "").trim();
  const sessionID = rawSessionID ? normalizeSessionID(rawSessionID) : "";
  const kind = String(req.query?.kind || "single").trim().toLowerCase();
  const limit = Math.max(1, Math.min(TOP_RESULTS_MAX, Math.floor(Number(req.query?.limit)) || 10));
  const overlap = String(req.query?.overlap || "") === "true";

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!event) return res.status(400).json({ error: "Missing event" });
  if (!Object.hasOwn(TOP_RESULT_KINDS, kind)) return res.status(400).json({ error: "Unknown kind" });

  try {
    const stats = await getTopResultsStats({ userID, event, sessionID });

    if (kind === "single") {
      const ranks = await getTopSinglesForScope({ userID, event, sessionID, limit });
      // Scopes from before SINGLERANK can be missing rows; rank those from the solves.
      if (stats && ranks.length >= Math.min(limit, Number(stats.SolveCountIncluded || 0))) {
        const items = ranks.map((rank) => ({
          ms: Number(rank.FinalTimeMs),
          penalty: rank.Penalty || "",
          startSolveSK: rank.SolveSK,
          startAt: rank.CreatedAt || null,
          endAt: rank.CreatedAt || null,
          sessionID: rank.SessionID || null,
        }));
        return res.json({ ok: true, items });
      }
    }

    const results = await getRankedResultsForScope({ userID, event, sessionID, stats });
    const items = results[kind][overlap ? "rolling" : "separate"].slice(0, limit);
    return res.json({ ok: true, items });
  } catch (e) {
    console.error("GET /api/topResults error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- TAG QUERIES --------------------
app.get("/api/solvesByTag/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const rawTagKey = String(req.query?.tagKey || "").trim();
  const rawTagValue = String(req.query?.tagValue || "").trim();
  const event = normalizeEvent(req.query?.event || "");
  const sessionIDRaw = String(req.query?.sessionID || "").trim();
  const sessionID = sessionIDRaw ? normalizeSessionID(sessionIDRaw) : "";
  const limit = Math.max(1, Math.min(500, Number(req.query?.limit || 100)));
  const hydrate = String(req.query?.hydrate || "true").toLowerCase() !== "false";
  const cursorRaw = req.query?.cursor ? String(req.query.cursor) : null;

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!rawTagKey) return res.status(400).json({ error: "Missing tagKey" });
  if (!rawTagValue) return res.status(400).json({ error: "Missing tagValue" });

  if (!ALLOWED_TAG_KEYS.has(rawTagKey)) {
    return res.status(400).json({ error: "Invalid tagKey" });
  }

  const canonicalTagValue = normalizeAlgorithmTagValue(rawTagKey, rawTagValue) || rawTagValue;
  const tagValueNorm = normalizeTagIndexValue(canonicalTagValue);

  let keyConditionExpression = "GSI3PK = :pk";
  const exprValues = {
    ":pk": `TAG#${userID}#${rawTagKey}#${tagValueNorm}`,
  };

  if (event && sessionID) {
    keyConditionExpression += " AND begins_with(GSI3SK, :sk)";
    exprValues[":sk"] = `${event}#${sessionID}#`;
  } else if (event) {
    keyConditionExpression += " AND begins_with(GSI3SK, :sk)";
    exprValues[":sk"] = `${event}#`;
  }

  let cursor = undefined;
  if (cursorRaw) {
    try {
      cursor = JSON.parse(decodeURIComponent(cursorRaw));
    } catch {
      cursor = undefined;
    }
  }

  try {
    if (ENABLE_SPARSE_TAG_READS && ["CubeModel", "CrossColor", "Method"].includes(rawTagKey)) {
      const sparseOut = await querySolvesBySparseTag(ddb, TABLE, userID, rawTagKey, rawTagValue, {
        event,
        sessionID,
        limit,
        cursor,
      });

      return res.json({
        ok: true,
        items: sparseOut.items || [],
        lastKey: sparseOut.lastKey || null,
        source: "sparse-gsi",
      });
    }

    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: "GSI3",
        KeyConditionExpression: keyConditionExpression,
        ExpressionAttributeValues: exprValues,
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: cursor,
      })
    );

    const tagItems = out.Items || [];

    if (!hydrate) {
      return res.json({
        ok: true,
        items: tagItems,
        lastKey: out.LastEvaluatedKey || null,
      });
    }

    const keys = tagItems
      .filter((it) => it?.SolvePK && it?.SolveSK)
      .map((it) => ({ PK: it.SolvePK, SK: it.SolveSK }));

    const solves = await batchGetItems(keys);
    const solveMap = new Map(solves.map((s) => [`${s.PK}|${s.SK}`, s]));

    const hydrated = tagItems
      .map((it) => solveMap.get(`${it.SolvePK}|${it.SolveSK}`))
      .filter(Boolean)
      .sort((a, b) => String(b.CreatedAt || "").localeCompare(String(a.CreatedAt || "")));

    return res.json({
      ok: true,
      items: hydrated,
      lastKey: out.LastEvaluatedKey || null,
      source: "solvetag",
    });
  } catch (e) {
    console.error("GET /api/solvesByTag error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/solve", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    const event = normalizeEvent(req.body?.event);
    const sessionID = normalizeSessionID(req.body?.sessionID || "main");
    const rawTimeMs = Number(req.body?.rawTimeMs ?? req.body?.ms);
    const createdAt = resolveImportedCreatedAt(req.body, Date.now());

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!event) return res.status(400).json({ error: "Missing event" });
    if (!Number.isFinite(rawTimeMs) || rawTimeMs < 0) {
      return res.status(400).json({ error: "Invalid rawTimeMs" });
    }

    const penalty = normalizePenalty(req.body?.penalty ?? null);
    const scramble = req.body?.scramble ?? "";
    const note = req.body?.note ?? "";
    const tags = req.body?.tags ?? {};

    const solveItem = buildSolveItem({
      userID,
      event,
      sessionID,
      rawTimeMs,
      penalty,
      scramble,
      note,
      tags,
      createdAt,
    });

    await withDbPhase("solve:add:write-solve-and-tags", () =>
      putSolveAndTagItems(ddb, TABLE, solveItem)
    );
    await withDbPhase("solve:add:single-ranks", () =>
      syncSingleRankItemsForMutation({ userID, oldSolve: null, newSolve: solveItem })
    );

    const tagScopeMutations = buildTagScopeMutationsForSolveMutation(null, solveItem);

    const [sessionStats, eventStats] = await Promise.all([
      withDbPhase("solve:add:session-stats", () =>
        applyIncrementalStatsForScope({
          userID,
          event: solveItem.Event,
          sessionID: solveItem.SessionID,
          addSolve: solveItem,
        })
      ),
      withDbPhase("solve:add:event-stats", () =>
        applyIncrementalStatsForScope({
          userID,
          event: solveItem.Event,
          addSolve: solveItem,
        })
      ),
    ]);
    queueTagStatsInvalidationInBackground(`add:${userID}:${solveItem.Event}`, userID, tagScopeMutations);
    await withDbPhase("solve:add:day-buckets", () =>
      markDayBucketsDirtyForSolveMutation({
        userID,
        newSolve: solveItem,
      })
    );

    publishSolveSync(req, userID, { op: "add", items: [solveItem], sessionStats });

    return res.json({
      ok: true,
      item: solveItem,
      sessionStats,
      eventStats,
      dayBuckets: { queued: true },
    });
  } catch (e) {
    console.error("POST /api/solve error:", e);
    if (isUpstreamNetworkError(e)) {
      return res.status(503).json({
        error: "Database temporarily unreachable",
        upstreamUnreachable: true,
      });
    }
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/importJobs", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    const format = String(req.body?.format || "unknown").trim() || "unknown";
    const sourceKey = normalizeImportSourceKey(req.body?.sourceKey || "");
    const totalSolves = Math.max(0, Number(req.body?.totalSolves || 0));
    const totalChunks = Math.max(0, Number(req.body?.totalChunks || 0));
    const label = String(req.body?.label || "").trim().slice(0, 160);
    const metadata =
      req.body?.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {};

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    const profile = await getUserProfile(userID);
    if (!profile) return res.status(404).json({ error: "User not found" });

    // A file bigger than the whole allowance can't fit however much of it is already imported, so
    // say so before writing anything. Otherwise overlap with earlier imports is unknown until the
    // chunks are checked, and each chunk reserves only what is actually new.
    const allowance = getImportSolveAllowance(profile);
    if (allowance.used >= allowance.limit || totalSolves > allowance.limit) {
      throw buildImportSolveLimitError({
        requested: totalSolves,
        used: allowance.used,
        limit: allowance.limit,
        isPaid: allowance.isPaid,
      });
    }

    const jobID = createImportJobID();
    const ts = nowIso();
    const item = {
      PK: `USER#${userID}`,
      SK: buildImportJobSK(jobID),
      ItemType: "IMPORTJOB",
      JobID: jobID,
      UserID: userID,
      Status: "PENDING",
      Format: format,
      SourceKey: sourceKey,
      Label: label,
      Metadata: metadata,
      TotalSolves: totalSolves,
      ProcessedSolves: 0,
      TotalChunks: totalChunks,
      ReceivedChunks: 0,
      AffectedEvents: [],
      AffectedSessions: [],
      Recompute: {
        sessionsCompleted: 0,
        totalSessions: 0,
        eventsCompleted: 0,
        totalEvents: 0,
      },
      CreatedAt: ts,
      UpdatedAt: ts,
      StartedAt: null,
      FinalizedAt: null,
      CompletedAt: null,
      FailedAt: null,
      Error: null,
    };

    await putImportJobItem(item);
    return res.json({ ok: true, job: publicImportJob(item) });
  } catch (e) {
    console.error("POST /api/importJobs error:", e);
    return res.status(Number(e?.statusCode) || 500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/importJobs/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const limit = Number(req.query?.limit || 20);

    if (!userID) return res.status(400).json({ error: "Missing userID" });

    const items = await listImportJobs(userID, limit);
    // Only when asked for: the banner polls this route and has no use for it.
    const allowance = req.query?.allowance ? getImportSolveAllowance(await getUserProfile(userID)) : undefined;
    return res.json({ ok: true, items: items.map((item) => publicImportJob(item)), allowance });
  } catch (e) {
    console.error("GET /api/importJobs/:userID error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/importJobs/:userID/:jobID", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const jobID = String(req.params.jobID || "").trim();

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!jobID) return res.status(400).json({ error: "Missing jobID" });

    const item = await getImportJobItem(userID, jobID);
    if (!item) return res.status(404).json({ error: "Import job not found" });
    return res.json({ ok: true, job: publicImportJob(item) });
  } catch (e) {
    console.error("GET /api/importJobs/:userID/:jobID error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/importJobs/:userID/:jobID/cancel", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const jobID = String(req.params.jobID || "").trim();

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!jobID) return res.status(400).json({ error: "Missing jobID" });

    const item = await getImportJobItem(userID, jobID);
    if (!item) return res.status(404).json({ error: "Import job not found" });

    const status = normalizeImportJobStatus(item.Status);
    if (status === "COMPLETED") {
      return res.status(409).json({ error: "Completed jobs cannot be canceled" });
    }
    if (status === "FAILED") {
      return res.status(409).json({ error: "Failed jobs cannot be canceled" });
    }

    const next = {
      ...item,
      Status: "CANCELED",
      Error: null,
      UpdatedAt: nowIso(),
    };
    await putImportJobItem(next);
    // A background job's worker stops at its next chunk, recomputes stats for what landed and
    // clears the staged chunks; this starts one if none is running here.
    if (item.Mode === "BACKGROUND" || status === "PENDING") startImportWorker(userID, jobID);
    return res.json({ ok: true, job: publicImportJob(next) });
  } catch (e) {
    console.error("POST /api/importJobs/:userID/:jobID/cancel error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// Background import, step 1: store one chunk (any order, resendable) without writing solves yet.
app.post("/api/importJobs/:userID/:jobID/stage", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const jobID = String(req.params.jobID || "").trim();
    const index = Number(req.body?.index);
    const solves = Array.isArray(req.body?.solves) ? req.body.solves : [];

    if (!Number.isInteger(index) || index < 0 || index > 999999) {
      return res.status(400).json({ error: "Invalid chunk index" });
    }
    if (solves.length === 0) return res.status(400).json({ error: "Empty chunk" });
    if (solves.length > 5000) return res.status(400).json({ error: "Too many solves in one chunk (max 5000)" });

    const job = await getImportJobItem(userID, jobID);
    if (!job) return res.status(404).json({ error: "Import job not found" });
    const status = normalizeImportJobStatus(job.Status);
    if (status !== "PENDING") {
      return res.status(409).json({ error: `Import job is ${status.toLowerCase()}` });
    }

    const parts = splitImportChunkForStaging(solves);
    // A resend may have split differently, so its old parts go first.
    const pk = importStagePK(userID, jobID);
    const prefix = `CHUNK#${String(index).padStart(6, "0")}#`;
    const old = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": pk, ":prefix": prefix },
        ProjectionExpression: "PK, SK",
      })
    );
    const stale = (old.Items || []).filter((item) => Number(item.SK.slice(prefix.length)) >= parts.length);
    if (stale.length) await deleteItemsByKey(stale);

    const ts = nowIso();
    await batchWriteRequestsWithRetry(
      parts.map((part, i) => ({
        PutRequest: {
          Item: {
            PK: pk,
            SK: importStageSK(index, i),
            ItemType: "IMPORTSTAGE",
            UserID: userID,
            JobID: jobID,
            SolveCount: part.count,
            Data: part.data,
            CreatedAt: ts,
          },
        },
      }))
    );
    // Listed from the first chunk on, so staging that is never queued gets cleaned up.
    if (index === 0) {
      await ddb.send(
        new PutCommand({
          TableName: TABLE,
          Item: { ...importQueueKey(userID, jobID), ItemType: "IMPORTQUEUE", UserID: userID, JobID: jobID, CreatedAt: ts },
        })
      );
    }

    return res.json({ ok: true, index, parts: parts.length, bytes: parts.reduce((n, p) => n + p.data.length, 0) });
  } catch (e) {
    console.error("POST /api/importJobs/:userID/:jobID/stage error:", e);
    return res.status(Number(e?.statusCode) || 500).json({ error: e?.message || "Server error" });
  }
});

// Background import, step 2: every chunk is staged; hand the job to the worker.
app.post("/api/importJobs/:userID/:jobID/queue", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const jobID = String(req.params.jobID || "").trim();
    const totalChunks = Number(req.body?.totalChunks);
    if (!Number.isInteger(totalChunks) || totalChunks < 1) {
      return res.status(400).json({ error: "Invalid totalChunks" });
    }

    const job = await getImportJobItem(userID, jobID);
    if (!job) return res.status(404).json({ error: "Import job not found" });
    const status = normalizeImportJobStatus(job.Status);
    if (status !== "PENDING") {
      // Queued twice (a retried request) is fine.
      if (job.Mode === "BACKGROUND" && ["QUEUED", "RUNNING", "FINALIZING", "COMPLETED"].includes(status)) {
        return res.status(202).json({ ok: true, job: publicImportJob(job) });
      }
      return res.status(409).json({ error: `Import job is ${status.toLowerCase()}` });
    }

    const staged = await listImportStageKeys(userID, jobID);
    const have = new Set(staged.map((item) => Number(String(item.SK).split("#")[1])));
    const missing = [];
    for (let i = 0; i < totalChunks && missing.length < 50; i += 1) if (!have.has(i)) missing.push(i);
    if (missing.length) {
      return res.status(409).json({ error: "Some chunks were not uploaded", code: "CHUNKS_MISSING", missing });
    }

    const ts = nowIso();
    const next = {
      ...job,
      Status: "QUEUED",
      Mode: "BACKGROUND",
      TotalChunks: totalChunks,
      StagedSolves: staged.reduce((n, item) => n + Number(item.SolveCount || 0), 0),
      ScannedSolves: 0,
      QueuedAt: ts,
      UpdatedAt: ts,
      Error: null,
    };
    await putImportJobItem(next);
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { ...importQueueKey(userID, jobID), ItemType: "IMPORTQUEUE", UserID: userID, JobID: jobID, CreatedAt: job.CreatedAt || ts, QueuedAt: ts },
      })
    );
    startImportWorker(userID, jobID);
    return res.status(202).json({ ok: true, job: publicImportJob(next) });
  } catch (e) {
    console.error("POST /api/importJobs/:userID/:jobID/queue error:", e);
    return res.status(Number(e?.statusCode) || 500).json({ error: e?.message || "Server error" });
  }
});

// Writes one chunk of imported solves (shared by the upload route and the background worker).
// Solves already in the table are skipped, so a chunk can be resent safely. `beforeBatch(n)` is
// awaited before each batch call of n items, which is how the background worker paces itself.
async function writeImportSolves(userID, job, solves, { beforeBatch = null } = {}) {
  const solveItems = [];
  const seenSolveKeys = new Set();
  const sessionScopeKeys = new Set(Array.isArray(job.AffectedSessions) ? job.AffectedSessions : []);
  const eventSet = new Set(Array.isArray(job.AffectedEvents) ? job.AffectedEvents : []);
  const ensuredSessions = new Set();
  let validSolves = 0;

  for (const rawSolve of solves) {
    const event = normalizeEvent(rawSolve?.event || rawSolve?.Event);
    const sessionID = normalizeSessionID(
      rawSolve?.sessionID || rawSolve?.SessionID || rawSolve?._importSessionID || "main"
    );

    if (!event) continue;

    const sessionScopeKey = buildImportSessionScopeKey(event, sessionID);
    if (!sessionScopeKey) continue;

    if (!ensuredSessions.has(sessionScopeKey)) {
      await ensureSessionRecordExists(
        userID,
        event,
        sessionID,
        rawSolve?._importSessionName || rawSolve?.sessionName || rawSolve?.SessionName || null
      );
      ensuredSessions.add(sessionScopeKey);
    }

    let rawTimeMs = Number(
      rawSolve?.rawTimeMs ??
        rawSolve?.RawTimeMs ??
        rawSolve?.originalTime ??
        rawSolve?.OriginalTime ??
        rawSolve?.time ??
        rawSolve?.Time
    );
    if (!Number.isFinite(rawTimeMs) || rawTimeMs < 0) continue;

    const penalty = normalizePenalty(rawSolve?.penalty ?? rawSolve?.Penalty ?? null);
    if (
      penalty === "+2" &&
      typeof rawSolve?.originalTime === "undefined" &&
      typeof rawSolve?.OriginalTime === "undefined" &&
      typeof rawSolve?.rawTimeMs === "undefined" &&
      typeof rawSolve?.RawTimeMs === "undefined"
    ) {
      rawTimeMs = Math.max(0, rawTimeMs - 2000);
    }

    const createdAt = resolveImportedCreatedAt(rawSolve, Date.now() + validSolves);
    const scramble = rawSolve?.scramble ?? rawSolve?.Scramble ?? "";
    const solveID = buildDeterministicImportedSolveID({
      userID,
      event,
      sessionID,
      createdAt,
      rawTimeMs,
      scramble,
    });

    const solveItem = buildSolveItem({
      userID,
      event,
      sessionID,
      rawTimeMs,
      penalty,
      scramble,
      note: rawSolve?.note ?? rawSolve?.Note ?? "",
      tags: rawSolve?.tags ?? rawSolve?.Tags ?? {},
      createdAt,
      solveID,
    });

    sessionScopeKeys.add(sessionScopeKey);
    eventSet.add(event);
    validSolves += 1;

    // BatchWrite rejects repeated keys, and a repeat here is the same solve twice.
    const solveKey = `${solveItem.PK}|${solveItem.SK}`;
    if (seenSolveKeys.has(solveKey)) continue;
    seenSolveKeys.add(solveKey);
    solveItems.push(solveItem);
  }

  // Solves already in the table (an earlier import of the same data, or a retried chunk) are
  // left as they are, so edits made since aren't overwritten.
  const existingSolveItems = await batchGetItems(
    solveItems.map((item) => ({ PK: item.PK, SK: item.SK })),
    { projection: "#pk, #sk", names: { "#pk": "PK", "#sk": "SK" }, concurrency: IMPORT_DDB_CONCURRENCY }
  );
  const existingSolveKeys = new Set(existingSolveItems.map((item) => `${item?.PK}|${item?.SK}`));
  const newSolveItems = solveItems.filter(
    (item) => !existingSolveKeys.has(`${item.PK}|${item.SK}`)
  );
  const accepted = newSolveItems.length;

  // Index items are all written before any solve: a solve that exists then implies its tag and
  // rank items were written, which is what lets a retry skip it. Within each phase the batches
  // run in parallel, since one at a time leaves a big import waiting on round trips.
  const indexRequests = [];
  for (const solveItem of newSolveItems) {
    for (const tagItem of buildSolveTagItems(solveItem)) {
      indexRequests.push({ PutRequest: { Item: tagItem } });
    }
    for (const rankItem of buildSingleRankItemsForSolve(userID, solveItem)) {
      indexRequests.push({ PutRequest: { Item: rankItem } });
    }
  }
  const solveRequests = newSolveItems.map((solveItem) => ({ PutRequest: { Item: solveItem } }));

  await reserveImportSolveAllowance(userID, accepted);

  let wrote = 0;
  // How often DynamoDB pushed back (UnprocessedItems), reported so imports can be tuned.
  const throttle = { retries: 0, unprocessedItems: 0 };
  try {
    wrote += await batchWriteRequestsWithRetry(indexRequests, { concurrency: IMPORT_DDB_CONCURRENCY, stats: throttle, beforeBatch });
    wrote += await batchWriteRequestsWithRetry(solveRequests, { concurrency: IMPORT_DDB_CONCURRENCY, stats: throttle, beforeBatch });
  } catch (err) {
    await releaseImportSolveAllowance(userID, accepted);
    throw err;
  }

  return { accepted, wrote, throttle, eventSet, sessionScopeKeys };
}

app.post("/api/importJobs/:userID/:jobID/chunk", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const jobID = String(req.params.jobID || "").trim();
    const solves = Array.isArray(req.body?.solves) ? req.body.solves : [];

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!jobID) return res.status(400).json({ error: "Missing jobID" });
    if (solves.length === 0) return res.json({ ok: true, wrote: 0, accepted: 0, skipped: 0 });
    if (solves.length > 5000) {
      return res.status(400).json({ error: "Too many solves in one chunk (max 5000)" });
    }

    const job = await getImportJobItem(userID, jobID);
    if (!job) return res.status(404).json({ error: "Import job not found" });

    const status = normalizeImportJobStatus(job.Status);
    if (["FINALIZING", "COMPLETED", "FAILED", "CANCELED"].includes(status)) {
      return res.status(409).json({ error: `Import job is ${status.toLowerCase()}` });
    }

    const { accepted, wrote, throttle, eventSet, sessionScopeKeys } = await writeImportSolves(userID, job, solves);

    const ts = nowIso();
    const next = {
      ...job,
      Status: "RUNNING",
      StartedAt: job.StartedAt || ts,
      UpdatedAt: ts,
      Error: null,
      ProcessedSolves: Number(job.ProcessedSolves || 0) + accepted,
      ReceivedChunks: Number(job.ReceivedChunks || 0) + 1,
      AffectedEvents: Array.from(eventSet).sort((a, b) => a.localeCompare(b)),
      AffectedSessions: Array.from(sessionScopeKeys).sort((a, b) => a.localeCompare(b)),
    };
    await putImportJobItem(next);

    return res.json({
      ok: true,
      wrote,
      accepted,
      skipped: Math.max(0, solves.length - accepted),
      throttle,
      job: publicImportJob(next),
    });
  } catch (e) {
    console.error("POST /api/importJobs/:userID/:jobID/chunk error:", e);
    return res.status(Number(e?.statusCode) || 500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/importJobs/:userID/:jobID/finalize", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const jobID = String(req.params.jobID || "").trim();

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!jobID) return res.status(400).json({ error: "Missing jobID" });

    const job = await getImportJobItem(userID, jobID);
    if (!job) return res.status(404).json({ error: "Import job not found" });

    const status = normalizeImportJobStatus(job.Status);
    if (status === "COMPLETED") return res.json({ ok: true, job: publicImportJob(job) });
    if (status === "FAILED") return res.status(409).json({ error: "Import job failed" });
    if (status === "CANCELED") return res.status(409).json({ error: "Import job canceled" });

    const prepared =
      status === "FINALIZING"
        ? job
        : {
            ...job,
            Status: "FINALIZING",
            Error: null,
            FinalizedAt: nowIso(),
            UpdatedAt: nowIso(),
            Recompute: {
              sessionsCompleted: 0,
              totalSessions: Array.isArray(job.AffectedSessions) ? job.AffectedSessions.length : 0,
              eventsCompleted: 0,
              totalEvents: Array.isArray(job.AffectedEvents) ? job.AffectedEvents.length : 0,
            },
          };
    if (status !== "FINALIZING") {
      await putImportJobItem(prepared);
    }

    // Recomputing can outlast an HTTP request on large imports, so it runs in the background and
    // the client polls the job. A FINALIZING job nobody is working on (server restart) is picked
    // up again here.
    const runKey = `${userID}|${jobID}`;
    if (!runningImportFinalizations.has(runKey)) {
      runningImportFinalizations.add(runKey);
      runInBackground(`import-finalize:${jobID}`, async () => {
        try {
          await finalizeImportJob(userID, jobID);
        } finally {
          runningImportFinalizations.delete(runKey);
        }
      });
    }

    return res.status(202).json({ ok: true, job: publicImportJob(prepared) });
  } catch (e) {
    console.error("POST /api/importJobs/:userID/:jobID/finalize error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/importSolvesBatch", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    const event = normalizeEvent(req.body?.event);
    const sessionID = normalizeSessionID(req.body?.sessionID || "main");
    const solves = Array.isArray(req.body?.solves) ? req.body.solves : [];
    const skipPostWriteRecompute = !!req.body?.skipPostWriteRecompute;

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!event) return res.status(400).json({ error: "Missing event" });
    if (solves.length === 0) return res.json({ ok: true, addedSolves: [], wrote: 0 });
    if (solves.length > 5000) {
      return res.status(400).json({ error: "Too many solves in one batch (max 5000)" });
    }

    await ensureSessionRecordExists(
      userID,
      event,
      sessionID,
      sessionID === "main" ? "Main" : null
    );

    const requests = [];
    const addedSolves = [];
    const baseNow = Date.now();

    for (let i = 0; i < solves.length; i++) {
      const s = solves[i] || {};
      const penalty = normalizePenalty(s.penalty ?? s.Penalty ?? null);

      let rawTimeMs = Number(s.rawTimeMs ?? s.RawTimeMs ?? s.originalTime ?? s.OriginalTime ?? s.time ?? s.Time);
      if (!Number.isFinite(rawTimeMs) || rawTimeMs < 0) continue;

      if (
        penalty === "+2" &&
        typeof s.originalTime === "undefined" &&
        typeof s.OriginalTime === "undefined" &&
        typeof s.rawTimeMs === "undefined" &&
        typeof s.RawTimeMs === "undefined"
      ) {
        rawTimeMs = Math.max(0, rawTimeMs - 2000);
      }

      const createdAt = resolveImportedCreatedAt(s, baseNow + i);

      const solveItem = buildSolveItem({
        userID,
        event,
        sessionID,
        rawTimeMs,
        penalty,
        scramble: s.scramble ?? s.Scramble ?? "",
        note: s.note ?? s.Note ?? "",
        tags: s.tags ?? s.Tags ?? {},
        createdAt,
      });

      requests.push({ PutRequest: { Item: solveItem } });
      const tagItems = buildSolveTagItems(solveItem);
      for (const tagItem of tagItems) {
        requests.push({ PutRequest: { Item: tagItem } });
      }
      const rankItems = buildSingleRankItemsForSolve(userID, solveItem);
      for (const rankItem of rankItems) {
        requests.push({ PutRequest: { Item: rankItem } });
      }

      addedSolves.push({
        solveRef: solveItem.SK,
        time: solveItem.FinalTimeMs,
        rawTime: solveItem.RawTimeMs,
        originalTime: solveItem.RawTimeMs,
        scramble: solveItem.Scramble || "",
        event: solveItem.Event,
        penalty: solveItem.Penalty || null,
        note: solveItem.Note || "",
        datetime: solveItem.CreatedAt,
        tags: solveItem.Tags || {},
        sessionID: solveItem.SessionID || sessionID,
      });
    }

    await reserveImportSolveAllowance(userID, addedSolves.length);

    let wrote = 0;
    try {
      wrote = await batchWriteRequestsWithRetry(requests);
    } catch (err) {
      await releaseImportSolveAllowance(userID, addedSolves.length);
      throw err;
    }

    let sessionStats = null;
    let eventStats = null;
    let dayBuckets = { event, daysAffected: [] };

    if (addedSolves.length > 0 && !skipPostWriteRecompute) {
      [sessionStats, eventStats, dayBuckets] = await Promise.all([
        recomputeSessionStats(ddb, TABLE, userID, event, sessionID),
        recomputeEventStats(ddb, TABLE, userID, event),
        recomputeAllDayBucketsForEvent(userID, event),
      ]);
    }

    if (addedSolves.length > 0) {
      publishSolveSync(req, userID, {
        op: "import",
        scopes: [{ event, sessionID }],
        sessionStats,
      });
    }

    return res.json({ ok: true, addedSolves, wrote, sessionStats, eventStats, dayBuckets });
  } catch (e) {
    console.error("POST /api/importSolvesBatch error:", e);
    return res.status(Number(e?.statusCode) || 500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/wca/import", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    const wcaID = normalizeWcaId(req.body?.wcaID || req.body?.WCAID || "");
    const incomingSettings =
      req.body?.settings && typeof req.body.settings === "object" ? req.body.settings : {};

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!wcaID) return res.status(400).json({ error: "Missing WCA ID" });

    const userOut = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
      })
    );

    const userItem = userOut.Item || null;
    if (!userItem) return res.status(404).json({ error: "User not found" });

    const payload = await fetchWcaResultsPayload(wcaID);
    const competitionDateMap = await hydrateWcaCompetitionDateMap(payload);
    const rows = extractWcaResultEntries(payload, competitionDateMap);
    const { groups, skippedEvents } = buildWcaImportSolves(rows, incomingSettings);

    if (!groups.length) {
      return res.status(400).json({
        error: "No importable WCA solve data was found for that ID.",
      });
    }

    const requests = [];
    let importedSolveCount = 0;
    let importedEventCount = 0;
    let linkedSolveCount = 0;

    for (const group of groups) {
      const event = normalizeEvent(group.event);
      const sessionID = normalizeSessionID(group.sessionID);
      const solves = Array.isArray(group.solves) ? group.solves : [];
      if (!solves.length) continue;

      await ensureSessionRecordExists(
        userID,
        event,
        sessionID,
        sessionID === "main" ? "Main" : null
      );

      const existingSolves = await getAllSolvesForSession(userID, event, sessionID);
      const existingBySignature = new Map(
        existingSolves.map((item) => [buildWcaSolveSignature(item), item])
      );
      let groupAddedCount = 0;

      // Solves imported before competitions were tracked: link them from their
      // "WCA import · <competition> · <round>" note. Matching by note rather
      // than signature also catches solves whose dates were repaired since.
      for (const already of existingSolves) {
        if (already.Tag_Competition || already.Tags?.Competition) continue;
        const link = parseWcaImportNote(already.Note);
        if (!link) continue;
        const healed = buildSolveItem({
          userID,
          event: already.Event,
          sessionID: already.SessionID,
          rawTimeMs: getRawTimeMs(already),
          penalty: already.Penalty,
          scramble: already.Scramble ?? "",
          note: already.Note ?? "",
          tags: { ...(already.Tags || {}), ...link },
          createdAt: already.CreatedAt,
          solveID: already.SolveID,
          existing: already,
        });
        requests.push(...buildReplaceSolveAndTagRequests(already, healed));
        linkedSolveCount += 1;
      }

      for (let i = 0; i < solves.length; i++) {
        const s = solves[i] || {};
        const createdAt = resolveImportedCreatedAt(s, Date.now() + i * 1000);
        const signature = buildWcaSolveSignature({
          datetime: createdAt,
          rawTimeMs: s.rawTimeMs,
          penalty: s.penalty,
          note: s.note,
        });
        if (existingBySignature.has(signature)) continue;

        const solveItem = buildSolveItem({
          userID,
          event,
          sessionID,
          rawTimeMs: s.rawTimeMs,
          penalty: s.penalty,
          scramble: s.scramble ?? "",
          note: s.note ?? "",
          tags: s.tags ?? {},
          createdAt,
        });

        requests.push({ PutRequest: { Item: solveItem } });
        for (const tagItem of buildSolveTagItems(solveItem)) {
          requests.push({ PutRequest: { Item: tagItem } });
        }
        for (const rankItem of buildSingleRankItemsForSolve(userID, solveItem)) {
          requests.push({ PutRequest: { Item: rankItem } });
        }
        existingBySignature.set(signature, solveItem);
        importedSolveCount += 1;
        groupAddedCount += 1;
      }

      if (groupAddedCount > 0) importedEventCount += 1;
    }

    const competitionItems = buildWcaCompetitionItems(userID, rows, competitionDateMap);
    for (const item of competitionItems) {
      requests.push({ PutRequest: { Item: item } });
    }

    if (importedSolveCount > 0 || linkedSolveCount > 0) {
      await reserveImportSolveAllowance(userID, importedSolveCount, userItem);

      try {
        await batchWriteRequestsWithRetry(requests);
      } catch (err) {
        await releaseImportSolveAllowance(userID, importedSolveCount);
        throw err;
      }

      const affectedEvents = new Set();
      for (const group of groups) {
        if (!Array.isArray(group.solves) || !group.solves.length) continue;
        await recomputeSessionStats(ddb, TABLE, userID, group.event, group.sessionID);
        affectedEvents.add(normalizeEvent(group.event));
      }

      for (const event of affectedEvents) {
        if (!event) continue;
        await recomputeEventStats(ddb, TABLE, userID, event);
        await recomputeAllDayBucketsForEvent(userID, event);
      }
    } else if (requests.length) {
      // Nothing new to import, but keep competition names/results current.
      await batchWriteRequestsWithRetry(requests);
    }

    const mergedSettings = {
      ...(userItem.Settings && typeof userItem.Settings === "object" ? userItem.Settings : {}),
      ...incomingSettings,
      wcaImportLastSyncAt: nowIso(),
    };

    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
        UpdateExpression: "SET #WCAID = :wcaid, #Settings = :settings, #UpdatedAt = :updatedAt",
        ExpressionAttributeNames: {
          "#WCAID": "WCAID",
          "#Settings": "Settings",
          "#UpdatedAt": "UpdatedAt",
        },
        ExpressionAttributeValues: {
          ":wcaid": wcaID,
          ":settings": mergedSettings,
          ":updatedAt": nowIso(),
        },
      })
    );

    const updatedUser = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: "PROFILE" },
      })
    );

    return res.json({
      ok: true,
      importedSolveCount,
      importedEventCount,
      linkedSolveCount,
      competitionCount: competitionItems.length,
      skippedEvents,
      user: updatedUser.Item || null,
    });
  } catch (e) {
    console.error("POST /api/wca/import error:", e);
    return res.status(Number(e?.statusCode) || 500).json({ error: e?.message || "Server error" });
  }
});

async function queryAllPages(params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const out = await ddb.send(new QueryCommand({ ...params, ExclusiveStartKey }));
    items.push(...(out?.Items || []));
    ExclusiveStartKey = out?.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

app.get("/api/wca/competitions/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    if (!userID) return res.status(400).json({ error: "Missing userID" });

    const items = await queryAllPages({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": `USER#${userID}`, ":prefix": "WCACOMP#" },
    });

    items.sort((a, b) => String(b?.StartDay || "").localeCompare(String(a?.StartDay || "")));
    return res.json({ items });
  } catch (e) {
    console.error("GET /api/wca/competitions error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/wca/competitions/:userID/:competitionID", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.params.userID || "").trim();
    const competitionID = String(req.params.competitionID || "").trim();
    if (!userID || !competitionID) {
      return res.status(400).json({ error: "Missing userID or competitionID" });
    }

    const out = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `WCACOMP#${competitionID}` },
      })
    );
    const competition = out.Item || null;
    if (!competition) return res.status(404).json({ error: "Competition not found" });

    const tagItems = await queryAllPages({
      TableName: TABLE,
      IndexName: "GSI3",
      KeyConditionExpression: "GSI3PK = :pk",
      ExpressionAttributeValues: {
        ":pk": `TAG#${userID}#Competition#${normalizeTagIndexValue(competitionID)}`,
      },
    });
    const solves = await batchGetItems(
      tagItems
        .map((item) => ({ PK: item?.SolvePK, SK: item?.SolveSK }))
        .filter((key) => key.PK && key.SK)
    );
    solves.sort((a, b) => String(a?.CreatedAt || "").localeCompare(String(b?.CreatedAt || "")));

    return res.json({ competition, solves });
  } catch (e) {
    console.error("GET /api/wca/competitions/:competitionID error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// Moves up to this many solves answer right after an incremental stats pass
// (a few small reads per scope) and leave the authoritative rebuild to the
// background. Past it, the request rebuilds each scope itself, as before.
const MOVE_INCREMENTAL_STATS_MAX = 25;

app.post("/api/solves/move-session", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const startedAt = Date.now();
    const userID = String(req.body?.userID || "").trim();
    const fromEvent = normalizeEvent(req.body?.fromEvent);
    const fromSessionID = normalizeSessionID(req.body?.fromSessionID || "main");
    const toEvent = normalizeEvent(req.body?.toEvent || fromEvent);
    const toSessionID = normalizeSessionID(req.body?.toSessionID || "main");
    const solveRefsRaw = Array.isArray(req.body?.solveRefs) ? req.body.solveRefs : [];

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!fromEvent) return res.status(400).json({ error: "Missing fromEvent" });
    if (!toEvent) return res.status(400).json({ error: "Missing toEvent" });

    const solveRefs = Array.from(
      new Set(
        solveRefsRaw
          .map((ref) => String(ref || "").trim())
          .filter(Boolean)
          .map((ref) => (ref.startsWith("SOLVE#") ? ref : `SOLVE#${ref}`))
      )
    );

    if (solveRefs.length === 0) {
      return res.json({ ok: true, requested: 0, moved: 0, wrote: 0 });
    }

    if (solveRefs.length > 1000) {
      return res.status(400).json({ error: "Too many solves in one move (max 1000)" });
    }

    const readStartedAt = Date.now();
    const existingItems = await batchGetItems(
      solveRefs.map((solveRef) => ({
        PK: `USER#${userID}`,
        SK: solveRef,
      }))
    );
    const readMs = Date.now() - readStartedAt;

    const existingBySK = new Map(existingItems.map((item) => [String(item?.SK || ""), item]));
    const moves = [];
    const sessionScopes = new Map();
    const eventScopes = new Set();
    const tagScopeMutations = new Map();
    const dayBucketDirtyScopes = new Map();
    const dayBucketTimeZone = await getUserDayBucketTimeZone(userID);
    let skipped = 0;

    for (const solveRef of solveRefs) {
      const existing = existingBySK.get(solveRef);
      if (!existing) {
        skipped += 1;
        continue;
      }

      const rawTimeMs = getRawTimeMs(existing);
      if (!Number.isFinite(rawTimeMs) || rawTimeMs < 0) {
        skipped += 1;
        continue;
      }

      const oldEvent = normalizeEvent(existing.Event);
      const oldSessionID = normalizeSessionID(existing.SessionID);
      const nextEvent = toEvent;
      const nextSessionID = toSessionID;

      if (oldEvent === nextEvent && oldSessionID === nextSessionID) {
        skipped += 1;
        continue;
      }

      const rebuilt = buildSolveItem({
        userID,
        event: nextEvent,
        sessionID: nextSessionID,
        rawTimeMs,
        penalty: existing.Penalty,
        scramble: existing.Scramble ?? "",
        note: existing.Note ?? "",
        tags: existing.Tags ?? {},
        createdAt: existing.CreatedAt,
        solveID: existing.SolveID,
        existing,
      });

      moves.push({
        existing,
        rebuilt,
        writeRequests: [
          ...buildReplaceSolveAndTagRequests(existing, rebuilt),
          ...buildSingleRankMutationRequests({ userID, oldSolve: existing, newSolve: rebuilt }),
        ],
      });

      const dirtyScopes = buildDirtyDayBucketScopesFromSolveMutation({
        oldSolve: existing,
        newSolve: rebuilt,
        timeZone: dayBucketTimeZone,
      });
      for (const [key, scope] of dirtyScopes) dayBucketDirtyScopes.set(key, scope);

      sessionScopes.set(`${oldEvent}|${oldSessionID}`, { event: oldEvent, sessionID: oldSessionID });
      sessionScopes.set(`${nextEvent}|${nextSessionID}`, { event: nextEvent, sessionID: nextSessionID });
      eventScopes.add(oldEvent);
      eventScopes.add(nextEvent);
      addTagScopeMutation(tagScopeMutations, existing, "remove");
      addTagScopeMutation(tagScopeMutations, rebuilt, "add");
    }

    const useIncrementalStats = moves.length <= MOVE_INCREMENTAL_STATS_MAX;
    let wrote = 0;
    let writeMs = 0;
    let recomputeMs = 0;

    if (useIncrementalStats) {
      // Same order as a single-solve edit: write the solve, then apply its
      // remove/add delta, so each incremental pass sees the table as it is
      // after that solve (and only that solve) has moved. That gets counts,
      // mean, std dev and singles right before we answer.
      for (const move of moves) {
        const writeStartedAt = Date.now();
        wrote += await batchWriteRequestsWithRetry(move.writeRequests);
        writeMs += Date.now() - writeStartedAt;

        const statsStartedAt = Date.now();
        await applySolveMutationStats({ userID, oldSolve: move.existing, newSolve: move.rebuilt });
        recomputeMs += Date.now() - statsStartedAt;
      }

      // The incremental windows are not exact when a solve leaves or joins the
      // middle of a scope's history (best/worst averages, median), and a move
      // usually does both. Rebuild those scopes from their solves off the
      // request path; on a 50k-solve event that scan is what used to make the
      // move itself take ~25s.
      for (const scope of sessionScopes.values()) {
        queueBackgroundStatsRebuild(userID, scope.event, scope.sessionID);
      }
      for (const event of eventScopes) queueBackgroundStatsRebuild(userID, event);
    } else {
      const writeStartedAt = Date.now();
      wrote = await batchWriteRequestsWithRetry(moves.flatMap((move) => move.writeRequests));
      writeMs = Date.now() - writeStartedAt;

      const recomputeStartedAt = Date.now();
      await Promise.all([
        ...Array.from(sessionScopes.values()).map((scope) =>
          recomputeSessionStats(ddb, TABLE, userID, scope.event, scope.sessionID)
        ),
        ...Array.from(eventScopes.values()).map((event) => recomputeEventStats(ddb, TABLE, userID, event)),
      ]);
      recomputeMs = Date.now() - recomputeStartedAt;
    }

    await markDayBucketScopesDirty(userID, dayBucketDirtyScopes);
    queueTagStatsInvalidationInBackground(
      `move-session:${userID}:${fromEvent}:${toEvent}`,
      userID,
      tagScopeMutations
    );

    publishSolveSync(req, userID, {
      op: "move",
      scopes: [
        ...Array.from(sessionScopes.values()),
        { event: fromEvent, sessionID: fromSessionID },
        { event: toEvent, sessionID: toSessionID },
      ],
      solveRefs,
    });

    return res.json({
      ok: true,
      requested: solveRefs.length,
      moved: solveRefs.length - skipped,
      skipped,
      wrote,
      timings: {
        totalMs: Date.now() - startedAt,
        readMs,
        writeMs,
        recomputeMs,
      },
      statsMode: useIncrementalStats ? "incremental" : "rebuild",
      fromEvent,
      fromSessionID,
      toEvent,
      toSessionID,
    });
  } catch (e) {
    console.error("POST /api/solves/move-session error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/solves/bulk-tags", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    const updatesRaw = Array.isArray(req.body?.updates) ? req.body.updates : [];

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!updatesRaw.length) return res.json({ ok: true, updated: 0, items: [] });
    if (updatesRaw.length > 1000) {
      return res.status(400).json({ error: "Too many solves in one bulk tag update (max 1000)" });
    }

    const normalizedUpdates = Array.from(
      new Map(
        updatesRaw
          .map((entry) => {
            const solveRef = String(entry?.solveRef || "").trim();
            const ref = solveRef && !solveRef.startsWith("SOLVE#") ? `SOLVE#${solveRef}` : solveRef;
            const tags = entry?.tags && typeof entry.tags === "object" ? entry.tags : {};
            return [ref, { solveRef: ref, tags }];
          })
          .filter(([solveRef]) => Boolean(solveRef))
      ).values()
    );

    if (!normalizedUpdates.length) return res.json({ ok: true, updated: 0, items: [] });

    const existingItems = await batchGetItems(
      normalizedUpdates.map(({ solveRef }) => ({
        PK: `USER#${userID}`,
        SK: solveRef,
      }))
    );
    const existingBySK = new Map(existingItems.map((item) => [String(item?.SK || ""), item]));

    const writeRequests = [];
    const tagScopeMutations = new Map();
    const dayBucketDirtyScopes = new Map();
    const dayBucketTimeZone = await getUserDayBucketTimeZone(userID);
    const updatedItems = [];

    for (const update of normalizedUpdates) {
      const existing = existingBySK.get(update.solveRef);
      if (!existing) continue;

      const nextTags = update.tags && typeof update.tags === "object" ? update.tags : {};
      const rebuilt = buildSolveItem({
        userID,
        event: existing.Event,
        sessionID: existing.SessionID,
        rawTimeMs: getRawTimeMs(existing),
        penalty: existing.Penalty,
        scramble: existing.Scramble ?? "",
        note: existing.Note ?? "",
        tags: nextTags,
        createdAt: existing.CreatedAt,
        solveID: existing.SolveID,
        existing,
      });

      const oldPairs = getSolveTagPairsFromItem(existing)
        .map((pair) => `${String(pair?.key || "").trim()}|${String(pair?.value || "").trim()}`)
        .sort((a, b) => a.localeCompare(b))
        .join("||");
      const newPairs = getSolveTagPairsFromItem(rebuilt)
        .map((pair) => `${String(pair?.key || "").trim()}|${String(pair?.value || "").trim()}`)
        .sort((a, b) => a.localeCompare(b))
        .join("||");

      if (oldPairs === newPairs) {
        updatedItems.push(existing);
        continue;
      }

      writeRequests.push(...buildReplaceSolveAndTagRequests(existing, rebuilt));
      addTagScopeMutation(tagScopeMutations, existing, "remove");
      addTagScopeMutation(tagScopeMutations, rebuilt, "add");
      const dirtyScopes = buildDirtyDayBucketScopesFromSolveMutation({
        oldSolve: existing,
        newSolve: rebuilt,
        timeZone: dayBucketTimeZone,
      });
      for (const [key, scope] of dirtyScopes) dayBucketDirtyScopes.set(key, scope);
      updatedItems.push(rebuilt);
    }

    const wrote = await batchWriteRequestsWithRetry(writeRequests);

    // Mark before responding so the client's refetch of tag stats and day
    // buckets (which carry per-tag summaries) recomputes them.
    await Promise.all([
      markTagStatsScopesDirty(userID, tagScopeMutations),
      markDayBucketScopesDirty(userID, dayBucketDirtyScopes),
    ]);

    publishSolveSync(req, userID, { op: "update", items: updatedItems });

    return res.json({
      ok: true,
      updated: updatedItems.length,
      wrote,
      items: updatedItems,
    });
  } catch (e) {
    console.error("POST /api/solves/bulk-tags error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.put("/api/solve/:userID/:solveRef", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const solveRef = String(req.params.solveRef || "").trim();
  const updates = req.body?.updates;

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!solveRef) return res.status(400).json({ error: "Missing solveRef" });
  if (!updates || typeof updates !== "object") {
    return res.status(400).json({ error: "Missing updates" });
  }

  try {
    const existing = await getSolveItem(userID, solveRef);
    if (!existing) return res.status(404).json({ error: "Solve not found" });

    const nextEvent = normalizeEvent(updates.Event ?? existing.Event);
    const nextSessionID = normalizeSessionID(updates.SessionID ?? existing.SessionID);

    let nextRawTimeMs =
      typeof updates.RawTimeMs !== "undefined"
        ? Number(updates.RawTimeMs)
        : getRawTimeMs(existing);

    if (!Number.isFinite(nextRawTimeMs) || nextRawTimeMs < 0) {
      return res.status(400).json({ error: "Invalid RawTimeMs in updates" });
    }

    const nextPenalty =
      typeof updates.Penalty !== "undefined"
        ? normalizePenalty(updates.Penalty)
        : normalizePenalty(existing.Penalty);

    const nextScramble =
      typeof updates.Scramble !== "undefined" ? updates.Scramble : existing.Scramble ?? "";

    const nextNote =
      typeof updates.Note !== "undefined" ? updates.Note : existing.Note ?? "";

    const nextTags =
      typeof updates.Tags !== "undefined" ? updates.Tags : existing.Tags ?? {};

    const rebuilt = buildSolveItem({
      userID,
      event: nextEvent,
      sessionID: nextSessionID,
      rawTimeMs: nextRawTimeMs,
      penalty: nextPenalty,
      scramble: nextScramble,
      note: nextNote,
      tags: nextTags,
      createdAt: existing.CreatedAt,
      solveID: existing.SolveID,
      existing,
    });

    for (const [k, v] of Object.entries(updates)) {
      if (
        [
          "PK",
          "SK",
          "Event",
          "SessionID",
          "RawTimeMs",
          "FinalTimeMs",
          "Penalty",
          "IsDNF",
          "Scramble",
          "Note",
          "Tags",
          "CreatedAt",
          "UpdatedAt",
          "SolveID",
          "GSI1PK",
          "GSI1SK",
          "GSI2PK",
          "GSI2SK",
          "SolveTagSK",
          "CubeModelIdx",
          "StartColorIdx",
          "MethodIdx",
          "GSI3PK",
          "GSI3SK",
          "Tag_CubeModel",
          "Tag_CrossColor",
          "Tag_Method",
          "Tag_TimerInput",
          "Tag_Custom1",
          "Tag_Custom2",
          "Tag_Custom3",
          "Tag_Custom4",
          "Tag_Custom5",
        ].includes(k)
      ) {
        continue;
      }
      rebuilt[k] = v;
    }

    const existingEvent = normalizeEvent(existing.Event);
    const rebuiltEvent = normalizeEvent(rebuilt.Event);
    const existingSessionID = normalizeSessionID(existing.SessionID);
    const rebuiltSessionID = normalizeSessionID(rebuilt.SessionID);
    const existingPenalty = normalizePenalty(existing.Penalty);
    const rebuiltPenalty = normalizePenalty(rebuilt.Penalty);
    const existingRawTimeMs = getRawTimeMs(existing);
    const rebuiltRawTimeMs = getRawTimeMs(rebuilt);
    const existingCreatedAt = String(existing.CreatedAt || "").trim();
    const rebuiltCreatedAt = String(rebuilt.CreatedAt || "").trim();
    const tagFingerprint = (solve) =>
      getSolveTagPairsFromItem(solve)
        .map((pair) => `${String(pair?.key || "").trim()}|${String(pair?.value || "").trim()}`)
        .sort((a, b) => a.localeCompare(b))
        .join("||");
    const tagsChanged = tagFingerprint(existing) !== tagFingerprint(rebuilt);
    const coreSolveShapeChanged =
      existingEvent !== rebuiltEvent ||
      existingSessionID !== rebuiltSessionID ||
      existingPenalty !== rebuiltPenalty ||
      existingRawTimeMs !== rebuiltRawTimeMs ||
      existingCreatedAt !== rebuiltCreatedAt;

    await withDbPhase("solve:edit:write-solve-and-tags", () =>
      replaceSolveAndTagItems(ddb, TABLE, existing, rebuilt)
    );

    if (!coreSolveShapeChanged) {
      if (tagsChanged) {
        queueTagStatsInvalidationInBackground(
          `edit-tags:${userID}:${rebuilt.Event}`,
          userID,
          buildTagScopeMutationsForSolveMutation(existing, rebuilt)
        );
        // Day buckets carry per-tag summaries, so a tag change stales them too.
        await withDbPhase("solve:edit:day-buckets", () =>
          markDayBucketsDirtyForSolveMutation({ userID, oldSolve: existing, newSolve: rebuilt })
        );
      }

      publishSolveSync(req, userID, { op: "update", items: [rebuilt] });
      return res.json({ ok: true, item: rebuilt });
    }

    await withDbPhase("solve:edit:single-ranks", () =>
      syncSingleRankItemsForMutation({ userID, oldSolve: existing, newSolve: rebuilt })
    );

    await withDbPhase("solve:edit:stats", () =>
      applySolveMutationStats({
        userID,
        oldSolve: existing,
        newSolve: rebuilt,
      })
    );
    queueTagStatsInvalidationInBackground(
      `edit:${userID}:${rebuilt.Event}`,
      userID,
      buildTagScopeMutationsForSolveMutation(existing, rebuilt)
    );

    await withDbPhase("solve:edit:day-buckets", () =>
      markDayBucketsDirtyForSolveMutation({
        userID,
        oldSolve: existing,
        newSolve: rebuilt,
      })
    );

    publishSolveSync(req, userID, {
      op: "update",
      scopes: [{ event: existing.Event, sessionID: existing.SessionID }],
      items: [rebuilt],
    });
    return res.json({ ok: true, item: rebuilt });
  } catch (e) {
    console.error("PUT /api/solve error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.put("/api/solvePenalty/:userID/:solveRef", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const solveRef = String(req.params.solveRef || "").trim();
  const penalty = normalizePenalty(req.body?.penalty ?? null);

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!solveRef) return res.status(400).json({ error: "Missing solveRef" });

  try {
    const existing = await getSolveItem(userID, solveRef);
    if (!existing) return res.status(404).json({ error: "Solve not found" });

    const existingRawTimeMs = getRawTimeMs(existing);
    const existingPenalty = normalizePenalty(existing.Penalty);
    const rawTimeMs =
      Number.isFinite(Number(req.body?.rawTimeMs))
        ? Number(req.body.rawTimeMs)
        : existingRawTimeMs;

    if (!Number.isFinite(rawTimeMs) || rawTimeMs < 0) {
      return res.status(400).json({ error: "Invalid rawTimeMs" });
    }

    if (rawTimeMs === existingRawTimeMs && penalty === existingPenalty) {
      return res.json({ ok: true, item: existing, skipped: true });
    }

    const updated = buildSolveItem({
      userID,
      event: existing.Event,
      sessionID: existing.SessionID,
      rawTimeMs,
      penalty,
      scramble: existing.Scramble ?? "",
      note: existing.Note ?? "",
      tags: existing.Tags ?? {},
      createdAt: existing.CreatedAt,
      solveID: existing.SolveID,
      existing,
    });

    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: updated,
      })
    );
    await syncSingleRankItemsForMutation({ userID, oldSolve: existing, newSolve: updated });

    await applySolveMutationStats({
      userID,
      oldSolve: existing,
      newSolve: updated,
    });
    queueTagStatsInvalidationInBackground(
      `penalty:${userID}:${updated.Event}`,
      userID,
      buildTagScopeMutationsForSolveMutation(existing, updated)
    );

    await withDbPhase("solve:penalty:day-buckets", () =>
      markDayBucketsDirtyForSolveMutation({
        userID,
        oldSolve: existing,
        newSolve: updated,
      })
    );

    publishSolveSync(req, userID, { op: "update", items: [updated] });
    return res.json({ ok: true, item: updated });
  } catch (e) {
    console.error("PUT /api/solvePenalty error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.delete("/api/solve/:userID/:solveRef", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const solveRef = String(req.params.solveRef || "").trim();

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!solveRef) return res.status(400).json({ error: "Missing solveRef" });

  try {
    const existing = await getSolveItem(userID, solveRef);
    if (!existing) return res.json({ ok: true, skipped: true });

    await deleteSolveAndTagItems(ddb, TABLE, existing);
    await syncSingleRankItemsForMutation({ userID, oldSolve: existing, newSolve: null });

    await applySolveMutationStats({
      userID,
      oldSolve: existing,
      newSolve: null,
    });
    queueTagStatsInvalidationInBackground(
      `delete:${userID}:${existing.Event}`,
      userID,
      buildTagScopeMutationsForSolveMutation(existing, null)
    );

    await withDbPhase("solve:delete:day-buckets", () =>
      markDayBucketsDirtyForSolveMutation({
        userID,
        oldSolve: existing,
        newSolve: null,
      })
    );

    publishSolveSync(req, userID, {
      op: "delete",
      scopes: [{ event: existing.Event, sessionID: existing.SessionID }],
      solveRefs: [solveRef],
    });
    return res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/solve error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- BATCH WRITE --------------------
app.post("/api/batchWrite", requireAdmin, async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const tableName = TABLE;
    const requests = req.body?.requests;

    if (!Array.isArray(requests) || requests.length === 0) {
      return res.json({ ok: true, wrote: 0, tableName });
    }

    const chunks = [];
    for (let i = 0; i < requests.length; i += 25) {
      chunks.push(requests.slice(i, i + 25));
    }

    let wrote = 0;

    for (const chunk of chunks) {
      let unprocessed = chunk;
      let attempt = 0;

      while (unprocessed.length > 0) {
        const out = await ddb.send(
          new BatchWriteCommand({
            RequestItems: { [tableName]: unprocessed },
          })
        );

        const next = out?.UnprocessedItems?.[tableName] || [];
        wrote += unprocessed.length - next.length;
        unprocessed = next;

        if (!unprocessed.length) break;

        attempt += 1;
        if (attempt > 8) {
          return res.status(500).json({
            ok: false,
            error: `batchWrite exceeded retries; unprocessed=${unprocessed.length}`,
            unprocessed,
            tableName,
          });
        }

        const delay = Math.round(80 * Math.pow(2, attempt));
        await new Promise((r) => setTimeout(r, delay));
      }
    }

    return res.json({ ok: true, wrote, tableName });
  } catch (e) {
    console.error("POST /api/batchWrite error:", e);
    return res.status(500).json({ ok: false, error: e?.message || "Server error" });
  }
});

// -------------------- RECOMPUTE --------------------
app.post("/api/recomputeSessionStats", async (req, res) => {
  try {
    const userID = String(req.body?.userID || "").trim();
    const event = normalizeEvent(req.body?.event);
    const sessionID = normalizeSessionID(req.body?.sessionID || "main");

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!event) return res.status(400).json({ error: "Missing event" });

    const item = await recomputeSessionStats(ddb, TABLE, userID, event, sessionID);
    const dayBuckets = await recomputeAllDayBucketsForEvent(userID, event);
    return res.json({ ok: true, item, dayBuckets });
  } catch (e) {
    console.error("POST /api/recomputeSessionStats error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/recomputeEventStats", async (req, res) => {
  try {
    const userID = String(req.body?.userID || "").trim();
    const event = normalizeEvent(req.body?.event);

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!event) return res.status(400).json({ error: "Missing event" });

    const item = await recomputeEventStats(ddb, TABLE, userID, event);
    const dayBuckets = await recomputeAllDayBucketsForEvent(userID, event);
    return res.json({ ok: true, item, dayBuckets });
  } catch (e) {
    console.error("POST /api/recomputeEventStats error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// Loads one bucket scope (all events, one event, or one event's main session)
// for a day range, recomputing dirty / stale / incomplete buckets first.
async function loadDayBucketScopeItems(userID, { event, mainOnly, startDay, endDay, timeZone }) {
  const prefix = event
    ? mainOnly
      ? `DAYBUCKET#EVENT#${event}#MAIN`
      : `DAYBUCKET#EVENT#${event}`
    : "DAYBUCKET#ALL";

  const rangeStart = `${prefix}#${startDay || "0000-00-00"}`;
  const rangeEnd = `${prefix}#${endDay || "9999-99-99"}`;

  const dirtyPrefix = event
    ? mainOnly
      ? `DAYBUCKETDIRTY#EVENT#${event}#MAIN`
      : `DAYBUCKETDIRTY#EVENT#${event}`
    : "DAYBUCKETDIRTY#ALL";
  const dirtyRangeStart = `${dirtyPrefix}#${startDay || "0000-00-00"}`;
  const dirtyRangeEnd = `${dirtyPrefix}#${endDay || "9999-99-99"}`;

  const dirtyItems = await queryUserItemsByRange(userID, dirtyRangeStart, dirtyRangeEnd);

  const dirtyScopes = dirtyItems.map((item) => ({
    dayKey: String(item?.DayKey || "").trim(),
    event: String(item?.Event || "").trim(),
    mainOnly: item?.MainOnly === true,
    allEvents: String(item?.SK || "").startsWith("DAYBUCKETDIRTY#ALL#"),
  })).filter((scope) => scope.dayKey);

  if (dirtyScopes.length) {
    await recomputeDirtyDayBucketScopes(userID, dirtyScopes, timeZone);
  }

  const loadBucketItems = async () => queryUserItemsByRange(userID, rangeStart, rangeEnd);

  const buildScopeFromBucketItem = (item) => {
    const dayKey = String(item?.BucketDay || "").trim();
    if (!dayKey) return null;

    if (String(item?.SK || "").startsWith("DAYBUCKET#ALL#")) {
      return {
        dayKey,
        event: "",
        mainOnly: false,
        allEvents: true,
      };
    }

    const eventKey = normalizeEvent(item?.Event);
    if (!eventKey) return null;

    return {
      dayKey,
      event: eventKey,
      mainOnly: item?.SessionID === "main",
      allEvents: false,
    };
  };

  let rawItems = await loadBucketItems();
  const staleScopes = rawItems
    .filter((item) => item?.stale === true || !hasCurrentDayBucketVersion(item))
    .map(buildScopeFromBucketItem)
    .filter((scope) => scope && scope.dayKey && (scope.allEvents || scope.event));

  if (staleScopes.length) {
    await recomputeDirtyDayBucketScopes(userID, staleScopes, timeZone);
    rawItems = await loadBucketItems();
  }

  let items = rawItems.filter((item) => hasCurrentDayBucketVersion(item) && item?.stale !== true);
  // Also rebuilds buckets written before worst values were stored.
  const missingLargeAverageScopes = items
    .filter(
      (item) =>
        item &&
        ([25, 50, 100, 1000].some(
          (size) =>
            Number(item?.SolveCountTotal || 0) >= size &&
            !Number.isFinite(Number(item?.[`BestAo${size}Ms`]))
        ) ||
          (Number(item?.SolveCountIncluded || 0) > 0 && item?.WorstSingleMs == null))
    )
    .map((item) => ({
      dayKey: String(item?.BucketDay || "").trim(),
      event: String(item?.Event || "").trim(),
      mainOnly: item?.SessionID === "main",
      allEvents: String(item?.SK || "").startsWith("DAYBUCKET#ALL#"),
    }))
    .filter((scope) => scope.dayKey && (scope.allEvents || scope.event));

  if (missingLargeAverageScopes.length) {
    await recomputeDirtyDayBucketScopes(userID, missingLargeAverageScopes, timeZone);
    rawItems = await loadBucketItems();
    items = rawItems.filter((item) => hasCurrentDayBucketVersion(item) && item?.stale !== true);
  }

  return items;
}

// ?event=333[&mainOnly=true]  one event (optionally its main session)
// ?events=333,444[&mainOnly=true]  several events: items are merged per day,
//   and eventItems keeps the per-event buckets for breakdowns
// (neither)  all events, all sessions
app.get("/api/dayBuckets/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const event = normalizeEvent(req.query?.event);
  const events = Array.from(
    new Set(
      String(req.query?.events || "")
        .split(",")
        .map((value) => normalizeEvent(value))
        .filter(Boolean)
    )
  );
  const mainOnly = String(req.query?.mainOnly || "false").toLowerCase() === "true";
  const startDay = String(req.query?.startDay || "").trim();
  const endDay = String(req.query?.endDay || "").trim();

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (mainOnly && !event && !events.length) {
    return res.status(400).json({ error: "mainOnly requires event" });
  }

  try {
    const timeZone = await getUserDayBucketTimeZone(userID);

    if (events.length) {
      const perEvent = await Promise.all(
        events.map((ev) => loadDayBucketScopeItems(userID, { event: ev, mainOnly, startDay, endDay, timeZone }))
      );
      const eventItems = perEvent.flat();
      const byDay = new Map();
      for (const item of eventItems) {
        const day = String(item?.BucketDay || "").trim();
        if (!day) continue;
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push(item);
      }
      const items = Array.from(byDay.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, group]) => ({
          ...mergeDayBucketSummaries(group),
          BucketDay: day,
          Events: Array.from(new Set(group.map((item) => item?.Event).filter(Boolean))),
        }));
      return res.json({
        ok: true,
        items,
        eventItems,
        aggregateSummary: eventItems.length ? mergeDayBucketSummaries(eventItems) : null,
        scope: mainOnly ? "events-main" : "events",
        events,
        timeZone,
      });
    }

    const items = await loadDayBucketScopeItems(userID, { event, mainOnly, startDay, endDay, timeZone });
    const aggregateSummary = items.length ? mergeDayBucketSummaries(items) : null;
    return res.json({
      ok: true,
      items,
      aggregateSummary,
      scope: event ? (mainOnly ? "event-main" : "event") : "all-events",
      event: event || null,
      timeZone,
    });
  } catch (e) {
    console.error("GET /api/dayBuckets error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.post("/api/recomputeTagStats", async (req, res) => {
  try {
    const userID = String(req.body?.userID || "").trim();
    const event = normalizeEvent(req.body?.event);
    const sessionIDRaw = String(req.body?.sessionID || "").trim();
    const tagKey = String(req.body?.tagKey || "").trim();
    const tagValue = String(req.body?.tagValue || "").trim();
    const sessionID = sessionIDRaw ? normalizeSessionID(sessionIDRaw) : null;

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!event) return res.status(400).json({ error: "Missing event" });
    if (!tagKey) return res.status(400).json({ error: "Missing tagKey" });
    if (!tagValue) return res.status(400).json({ error: "Missing tagValue" });

    const item = await recomputeTagStats(ddb, TABLE, userID, event, sessionID, tagKey, tagValue);
    await clearTagStatsScopeDirty({ userID, event, sessionID, tagKey, tagValue });
    return res.json({ ok: true, item });
  } catch (e) {
    console.error("POST /api/recomputeTagStats error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/admin/backfill-session-stats/:userID", requireAdmin, async (req, res) => {
  try {
    const userID = String(req.params.userID || "").trim();
    if (!userID) return res.status(400).json({ error: "Missing userID" });

    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "SESSION#",
        },
      })
    );

    const sessions = out.Items || [];
    let processedSessions = 0;
    const eventSet = new Set();

    for (const s of sessions) {
      if (!s?.Event || !s?.SessionID) continue;
      await recomputeSessionStats(ddb, TABLE, userID, s.Event, s.SessionID);
      eventSet.add(s.Event);
      processedSessions += 1;
    }

    for (const ev of eventSet) {
      await recomputeEventStats(ddb, TABLE, userID, ev);
      await recomputeAllDayBucketsForEvent(userID, ev);
    }

    return res.json({
      ok: true,
      processedSessions,
      processedEvents: eventSet.size,
    });
  } catch (e) {
    console.error("POST /api/admin/backfill-session-stats error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- POSTS --------------------
app.post("/api/post", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    if (!userID) return res.status(400).json({ error: "Missing userID" });

    const timestamp = nowIso();
    const item = {
      PK: `USER#${userID}`,
      SK: `POST#${timestamp}`,
      ItemType: "POST",
      PostType: req.body?.postType ?? "solve",
      Note: req.body?.note ?? "",
      Event: req.body?.event ?? "",
      SolveList: req.body?.solveList ?? [],
      StatShare: req.body?.statShare ?? null,
      Comments: [],
      CreatedAt: timestamp,
      UpdatedAt: timestamp,
    };

    await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
    // Lets the feed skip followed accounts that haven't posted lately.
    await ddb
      .send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { PK: `USER#${userID}`, SK: "PROFILE" },
          UpdateExpression: "SET LastPostAt = :ts",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeValues: { ":ts": timestamp },
        })
      )
      .catch((err) => console.warn("LastPostAt update failed:", err?.name || err));
    const [friendIDs, payload] = await Promise.all([
      listPostAudienceIDs(userID),
      buildUserPostNotificationPayload(item, userID),
    ]);
    publishNotificationToUsers([userID, ...friendIDs], payload);
    return res.json({ ok: true, item });
  } catch (e) {
    console.error("POST /api/post error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Profile cards for many users in one request (list rows, feed authors, chat
// members). Same visibility as GET /api/user, minus the follow lists.
const PROFILE_BATCH_MAX = 500;
app.post("/api/profiles", async (req, res) => {
  if (!requirePkSk(res)) return;
  const viewerID = String(req.auth?.userID || "").trim();
  const isAdminViewer = !!req.auth?.isAdmin;
  const ids = Array.from(
    new Set(
      (Array.isArray(req.body?.ids) ? req.body.ids : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean)
    )
  ).slice(0, PROFILE_BATCH_MAX);

  try {
    const viewerProfile = viewerID && !isAdminViewer ? await getCachedUserProfile(viewerID) : null;
    const profiles = await mapWithConcurrency(ids, 25, (id) => getCachedUserProfile(id));
    const users = {};
    ids.forEach((id, i) => {
      users[id] = profiles[i]
        ? toProfileCard(
            sanitizeProfileForViewer(profiles[i], viewerID, id === viewerID ? null : viewerProfile, {
              isAdmin: isAdminViewer,
            })
          )
        : null;
    });
    return res.json({ ok: true, users });
  } catch (e) {
    console.error("POST /api/profiles error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Newest posts from the signed-in user and everyone they follow whose posts
// they may see, merged on the server. See server/lib/feed.js.
app.get("/api/feed", async (req, res) => {
  if (!requirePkSk(res)) return;
  const viewerID = String(req.auth?.userID || "").trim();
  if (!viewerID) return res.status(401).json({ error: "Sign in required", code: "UNAUTHENTICATED" });

  try {
    const limitRaw = Number(req.query?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 25;
    const viewer = await getCachedUserProfile(viewerID);
    if (!viewer) return res.status(404).json({ error: "User not found" });

    const followingIDs = getFollowing(viewer).filter((id) => id && id !== viewerID);
    const followed = await mapWithConcurrency(followingIDs, 25, (id) => getCachedUserProfile(id));

    const authors = [{ userID: viewerID, lastPostAt: viewer.LastPostAt || null, profile: viewer }];
    followingIDs.forEach((id, i) => {
      const owner = followed[i];
      if (!owner) return;
      if (buildViewerAccess(viewerID, owner, viewer).canView.posts !== true) return;
      authors.push({ userID: id, lastPostAt: owner.LastPostAt || null, profile: owner });
    });

    const { items, authorsRead, authorsTotal } = await buildFeed({
      authors,
      limit,
      fetchPosts: async ({ userID }, perAuthor) => {
        const out = await ddb.send(
          new QueryCommand({
            TableName: TABLE,
            KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
            ExpressionAttributeValues: { ":pk": `USER#${userID}`, ":pfx": "POST#" },
            ScanIndexForward: false,
            Limit: perAuthor,
          })
        );
        return out.Items || [];
      },
    });

    const authorCards = {};
    for (const author of authors) {
      if (!items.some((p) => p.AuthorID === author.userID)) continue;
      authorCards[author.userID] = toProfileCard(
        sanitizeProfileForViewer(author.profile, viewerID, author.userID === viewerID ? null : viewer)
      );
    }

    return res.json({ ok: true, items, authors: authorCards, authorsRead, authorsTotal });
  } catch (e) {
    console.error("GET /api/feed error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/posts/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  try {
    const limitRaw = Number(req.query?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50;
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "POST#",
        },
        ScanIndexForward: false,
        Limit: limit,
      })
    );

    return res.json({ ok: true, items: out.Items || [] });
  } catch (e) {
    console.error("GET /api/posts error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.delete("/api/post/:userID/:timestamp", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const timestamp = String(req.params.timestamp || "").trim();

  try {
    await ddb.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `POST#${timestamp}` },
      })
    );
    const friendIDs = await listPostAudienceIDs(userID);
    publishNotificationToUsers([userID, ...friendIDs], {
      type: "post.deleted",
      scope: "USER",
      ownerUserID: userID,
      timestamp,
    });
    return res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/post error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Comments are added one at a time. The server builds the comment from the
// signed-in user's profile, so nobody can post as someone else or rewrite the
// rest of the thread.
const COMMENT_MAX_LENGTH = 1000;
const COMMENTS_PER_POST_MAX = 500;

async function buildServerComment(req) {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return { error: "Comment is empty" };
  if (text.length > COMMENT_MAX_LENGTH) {
    return { error: `Comments can be at most ${COMMENT_MAX_LENGTH} characters` };
  }
  const authorID = req.auth.userID;
  const profile = (await getCachedUserProfile(authorID)) || {};
  return {
    comment: {
      text,
      author: profile.Username || profile.Name || authorID,
      userID: authorID,
      color: profile.Color || "#FFFFFF",
      profileEvent: profile.ProfileEvent || "333",
      profileScramble: profile.ProfileScramble || "",
      createdAt: nowIso(),
    },
  };
}

// Appends to an existing post only; never creates one.
async function appendCommentToPost(key, comment) {
  try {
    const out = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: key,
        UpdateExpression:
          "SET Comments = list_append(if_not_exists(Comments, :empty), :c), UpdatedAt = :u",
        ConditionExpression:
          "attribute_exists(PK) AND (attribute_not_exists(Comments) OR size(Comments) < :max)",
        ExpressionAttributeValues: {
          ":empty": [],
          ":c": [comment],
          ":u": nowIso(),
          ":max": COMMENTS_PER_POST_MAX,
        },
        ReturnValues: "ALL_NEW",
      })
    );
    return { comments: out.Attributes?.Comments || [comment] };
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") return { comments: null };
    throw e;
  }
}

app.post("/api/postComments/:userID/:timestamp", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const timestamp = String(req.params.timestamp || "").trim();
  if (!timestamp) return res.status(400).json({ error: "Missing timestamp" });

  try {
    const built = await buildServerComment(req);
    if (built.error) return res.status(400).json({ error: built.error });

    if (!(await canViewSection(req, userID, "posts"))) {
      return res.status(403).json({ error: "This is private", code: "PRIVATE", section: "posts" });
    }
    if (!(await canViewSection(req, userID, "comments"))) {
      return res
        .status(403)
        .json({ error: "They limit who can comment on their posts", code: "PRIVATE", section: "comments" });
    }

    const { comments } = await appendCommentToPost(
      { PK: `USER#${userID}`, SK: `POST#${timestamp}` },
      built.comment
    );
    if (!comments) {
      return res.status(404).json({ error: "Post not found or comment limit reached" });
    }

    const friendIDs = await listPostAudienceIDs(userID);
    publishNotificationToUsers([userID, ...friendIDs], {
      type: "post.comments.updated",
      scope: "USER",
      ownerUserID: userID,
      timestamp,
      comments,
      updatedAt: nowIso(),
    });

    return res.json({ ok: true, comment: built.comment, comments });
  } catch (e) {
    console.error("POST /api/postComments error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- CUSTOM EVENTS --------------------
app.post("/api/customEvent", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.body?.userID || "").trim();
  const eventName = String(req.body?.eventName || "").trim();
  const opts = req.body?.opts || {};

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!eventName) return res.status(400).json({ error: "Missing eventName" });

  const eventID = eventName.toUpperCase().replace(/\s+/g, "_");
  const ts = nowIso();

  const item = {
    PK: `USER#${userID}`,
    SK: `CUSTOMEVENT#${eventID}`,
    ItemType: "CUSTOMEVENT",
    EventID: eventID,
    EventName: eventName,
    CreatedAt: ts,
    UpdatedAt: ts,
  };

  if (opts?.isRelayEvent) {
    item.IsRelayEvent = true;
    item.RelayLegs = Array.isArray(opts.relayLegs) ? opts.relayLegs : [];
  }

  try {
    await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
    return res.json({ ok: true, item });
  } catch (e) {
    console.error("POST /api/customEvent error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Rename only touches EventName; EventID stays the original slug so sessions
// and solves under it don't move.
app.put("/api/customEvent/:userID/:eventID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  const eventID = String(req.params.eventID || "").trim();
  const eventName = String(req.body?.eventName || "").trim();

  if (!userID) return res.status(400).json({ error: "Missing userID" });
  if (!eventID) return res.status(400).json({ error: "Missing eventID" });
  if (!eventName) return res.status(400).json({ error: "Missing eventName" });
  if (eventName.length > 80) return res.status(400).json({ error: "Event name too long" });

  try {
    const out = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userID}`, SK: `CUSTOMEVENT#${eventID}` },
        UpdateExpression: "SET EventName = :name, UpdatedAt = :ts",
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeValues: { ":name": eventName, ":ts": nowIso() },
        ReturnValues: "ALL_NEW",
      })
    );
    return res.json({ ok: true, item: out.Attributes });
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") {
      return res.status(404).json({ error: "Custom event not found" });
    }
    console.error("PUT /api/customEvent error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/customEvents/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  try {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "CUSTOMEVENT#",
        },
      })
    );

    const items = (out.Items || []).map((it) => ({
      id: it.EventID,
      name: it.EventName,
      isRelayEvent: it.IsRelayEvent === true,
      relayLegs: Array.isArray(it.RelayLegs) ? it.RelayLegs : [],
    }));

    return res.json({ ok: true, items });
  } catch (e) {
    console.error("GET /api/customEvents error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- GROUPS --------------------
app.post("/api/group", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const ownerID = String(req.body?.ownerID || "").trim();
    const name = String(req.body?.name || "").trim();
    const providedGroupID = normalizeGroupID(req.body?.groupID || "");
    const color = String(req.body?.color || "").trim();
    const photo = String(req.body?.photo || "").trim();
    const isJoinable = req.body?.isJoinable === true;
    const isStreamRoom = req.body?.isStreamRoom === true || isJoinable;
    const memberIDs = normalizeMemberIDs([ownerID, ...(req.body?.memberIDs || [])]);

    if (!ownerID) return res.status(400).json({ error: "Missing ownerID" });
    if (!name) return res.status(400).json({ error: "Missing name" });
    if (memberIDs.length < (isJoinable ? 1 : 2)) {
      return res.status(400).json({
        error: isJoinable
          ? "Joinable rooms require at least 1 member"
          : "Groups require at least 2 members",
      });
    }

    const groupID =
      providedGroupID ||
      `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const conversationID = `GROUP#${groupID}`;
    const joinCode = groupID;

    const existing = await getGroupMeta(groupID);
    if (existing) {
      const members = await listGroupMembers(groupID);
      return res.json({ ok: true, item: existing, members, existed: true });
    }

    if (memberIDs.length > MAX_GROUP_MEMBERS) {
      return res.status(400).json({
        error: `Groups can have at most ${MAX_GROUP_MEMBERS} members`,
        code: "GROUP_FULL",
      });
    }

    const unreachable = await listUnreachableMembers(req, memberIDs);
    if (unreachable.length) return sendUnreachable(res, unreachable);

    const ts = nowIso();
    const groupMeta = buildGroupMetaItem({
      groupID,
      name,
      ownerID,
      memberIDs,
      conversationID,
      color,
      photo,
      isJoinable,
      joinCode,
      isStreamRoom,
      createdAt: ts,
    });
    const groupMembers = buildGroupMemberItems({ groupID, memberIDs, ownerID, createdAt: ts });
    const userGroups = buildUserGroupItems({
      groupID,
      memberIDs,
      ownerID,
      name,
      conversationID,
      color,
      photo,
      isJoinable,
      joinCode,
      isStreamRoom,
      createdAt: ts,
    });

    await createConversationRecords({
      conversationID,
      conversationType: "GROUP",
      memberIDs,
      name,
      createdBy: ownerID,
    });
    await batchWriteRequestsWithRetry(
      [groupMeta, ...groupMembers, ...userGroups].map((Item) => ({ PutRequest: { Item } }))
    );

    return res.json({ ok: true, item: groupMeta, members: groupMembers, existed: false });
  } catch (e) {
    console.error("POST /api/group error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/group/join", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const userID = String(req.body?.userID || "").trim();
    const requestedCode = normalizeGroupID(req.body?.groupID || req.body?.roomCode || "");

    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!requestedCode) return res.status(400).json({ error: "Missing room code" });

    const group = await getGroupMeta(requestedCode);
    if (!group) {
      return res.status(404).json({ error: "Room not found" });
    }

    if (group.IsJoinable !== true && group.IsStreamRoom !== true) {
      return res.status(403).json({ error: "This room is not open for joining" });
    }

    const existingMembers = await listGroupMembers(requestedCode);
    const existingMemberIDs = normalizeMemberIDs(existingMembers.map((member) => member?.UserID));

    if (existingMemberIDs.includes(userID)) {
      return res.json({
        ok: true,
        item: group,
        members: existingMembers,
        existed: true,
      });
    }

    if (!hasPlaceFor(existingMemberIDs, userID, MAX_GROUP_MEMBERS)) {
      return res.status(409).json({
        error: `This room is full (${MAX_GROUP_MEMBERS} members max)`,
        code: "GROUP_FULL",
      });
    }

    const ts = nowIso();
    const nextMemberIDs = normalizeMemberIDs([...existingMemberIDs, userID]);
    const conversationID = String(group?.ConversationID || `GROUP#${requestedCode}`).trim();

    const groupMember = buildGroupMemberItems({
      groupID: requestedCode,
      memberIDs: [userID],
      ownerID: String(group?.OwnerID || "").trim(),
      createdAt: ts,
    });
    const userGroup = buildUserGroupItems({
      groupID: requestedCode,
      memberIDs: [userID],
      ownerID: String(group?.OwnerID || "").trim(),
      name: String(group?.Name || requestedCode).trim(),
      conversationID,
      color: String(group?.Color || "").trim(),
      photo: String(group?.Photo || "").trim(),
      isJoinable: group.IsJoinable === true,
      joinCode: String(group?.JoinCode || requestedCode).trim(),
      isStreamRoom: group.IsStreamRoom === true,
      createdAt: ts,
    });

    await batchWriteRequestsWithRetry(
      [...groupMember, ...userGroup].map((Item) => ({ PutRequest: { Item } }))
    );

    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `GROUP#${requestedCode}`, SK: "META" },
        UpdateExpression: "SET MemberCount = :count, UpdatedAt = :updated",
        ExpressionAttributeValues: {
          ":count": nextMemberIDs.length,
          ":updated": ts,
        },
      })
    );

    const conversationMeta = await getConversationMeta(conversationID);
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          PK: `CONVO#${conversationID}`,
          SK: `MEMBER#${userID}`,
          ItemType: "CONVOMEMBER",
          ConversationID: conversationID,
          ConversationType: "GROUP",
          UserID: userID,
          Role: "MEMBER",
          JoinedAt: ts,
          CreatedAt: ts,
          UpdatedAt: ts,
        },
      })
    );

    await syncConversationMembership({
      conversationID,
      conversationType: "GROUP",
      memberIDs: nextMemberIDs,
      name: String(group?.Name || requestedCode).trim(),
      lastMessageAt: conversationMeta?.LastMessageAt || null,
      lastMessagePreview: conversationMeta?.LastMessagePreview || "",
      timestamp: ts,
    });

    const refreshedGroup = await getGroupMeta(requestedCode);
    const refreshedMembers = await listGroupMembers(requestedCode);

    return res.json({
      ok: true,
      item: refreshedGroup || {
        ...group,
        MemberCount: nextMemberIDs.length,
        UpdatedAt: ts,
      },
      members: refreshedMembers,
      existed: false,
    });
  } catch (e) {
    console.error("POST /api/group/join error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/groups/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  try {
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "GROUP#",
        },
      })
    );

    const items = (out.Items || []).sort((a, b) =>
      String(a.Name || "").localeCompare(String(b.Name || ""))
    );

    return res.json({ ok: true, items });
  } catch (e) {
    console.error("GET /api/groups error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- LIVE ROOMS --------------------
// A "live room" is a lightweight broadcast: a host keeps doing their normal
// solving session with "Go Live" on, and every scramble they draw gets
// published to anyone who has joined. Deliberately separate from the
// GROUP/conversation system used for battles + shared sessions above.
// roomID is always the hostID — one active room per host, discoverable
// straight from their profile with no separate join code.

async function getRoomMeta(roomID) {
  const out = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `ROOM#${roomID}`, SK: "META" },
      ConsistentRead: true,
    })
  );
  return out.Item || null;
}

// Both read every page: a single query stops at 1MB, which a big room's
// member list (or a long stream's scrambles) can pass.
async function listRoomMembers(roomID) {
  return queryAllPages({
    TableName: TABLE,
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
    ExpressionAttributeValues: {
      ":pk": `ROOM#${roomID}`,
      ":pfx": "MEMBER#",
    },
  });
}

async function listRoomScrambles(roomID, fromIndex = 0) {
  const items = await queryAllPages({
    TableName: TABLE,
    KeyConditionExpression: "PK = :pk AND SK >= :from",
    ExpressionAttributeValues: {
      ":pk": `ROOM#${roomID}`,
      ":from": `SCRAMBLE#${String(fromIndex).padStart(8, "0")}`,
    },
  });
  return items
    .filter((item) => item.SK.startsWith("SCRAMBLE#"))
    .sort((a, b) => (a.Index || 0) - (b.Index || 0));
}

// Spectators poll /state every couple of seconds; serve them from a ~1s
// snapshot so the room is read from DynamoDB about once a second however many
// are watching. Host actions and joins/leaves invalidate it straight away;
// spectator solves just show up on the next refresh.
const roomSnapshotCache = createTtlCache({ ttlMs: DEFAULT_TTL_MS });
setInterval(() => roomSnapshotCache.prune(), 60 * 1000).unref();

async function getRoomSnapshot(roomID) {
  return roomSnapshotCache.get(roomID, async () => {
    const [meta, scrambles, members] = await Promise.all([
      getRoomMeta(roomID),
      listRoomScrambles(roomID, 0),
      listRoomMembers(roomID),
    ]);
    return {
      meta,
      scrambles: scrambles.map((s) => ({ index: s.Index, event: s.Event, scramble: s.Scramble })),
      rows: sortLeaderboardRows(members.map(toLeaderboardRow)),
    };
  });
}

function normalizeRoomEvent(event) {
  return String(event || "333").trim() || "333";
}

app.post("/api/room/open", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const hostID = String(req.body?.hostID || "").trim();
    const hostName = String(req.body?.hostName || hostID).trim();
    const hostColor = String(req.body?.hostColor || "").trim();
    const event = normalizeRoomEvent(req.body?.event);
    if (!hostID) return res.status(400).json({ error: "Missing hostID" });

    const roomID = hostID;
    const ts = nowIso();

    // Clear out any stale scrambles/members from a previous broadcast.
    const [oldScrambles, oldMembers] = await Promise.all([
      listRoomScrambles(roomID, 0),
      listRoomMembers(roomID),
    ]);
    await deleteItemsByKey([
      ...oldScrambles.map((item) => ({ PK: item.PK, SK: item.SK })),
      ...oldMembers.map((item) => ({ PK: item.PK, SK: item.SK })),
    ]);

    const meta = {
      PK: `ROOM#${roomID}`,
      SK: "META",
      ItemType: "ROOM",
      RoomID: roomID,
      HostID: hostID,
      HostName: hostName,
      HostColor: hostColor,
      Event: event,
      Active: true,
      HostIndex: -1,
      CreatedAt: ts,
      UpdatedAt: ts,
    };
    const hostMember = {
      PK: `ROOM#${roomID}`,
      SK: `MEMBER#${hostID}`,
      ItemType: "ROOMMEMBER",
      RoomID: roomID,
      UserID: hostID,
      Name: hostName,
      Color: hostColor,
      Role: "HOST",
      CurrentIndex: -1,
      LastTime: null,
      JoinedAt: ts,
      UpdatedAt: ts,
    };

    await ddb.send(new PutCommand({ TableName: TABLE, Item: meta }));
    await ddb.send(new PutCommand({ TableName: TABLE, Item: hostMember }));
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${hostID}`, SK: "PROFILE" },
        UpdateExpression: "SET ActiveRoomID = :roomID",
        ExpressionAttributeValues: { ":roomID": roomID },
      })
    );
    roomSnapshotCache.invalidate(roomID);

    return res.json({ ok: true, item: meta });
  } catch (e) {
    console.error("POST /api/room/open error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/room/:roomID/close", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    const hostID = String(req.body?.hostID || "").trim();
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });

    const meta = await getRoomMeta(roomID);
    if (!meta) return res.status(404).json({ error: "Room not found" });
    if (meta.HostID !== hostID) {
      return res.status(403).json({ error: "Only the host can close this room" });
    }

    const ts = nowIso();
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `ROOM#${roomID}`, SK: "META" },
        UpdateExpression: "SET Active = :active, UpdatedAt = :updated",
        ExpressionAttributeValues: { ":active": false, ":updated": ts },
      })
    );
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${hostID}`, SK: "PROFILE" },
        UpdateExpression: "REMOVE ActiveRoomID",
      })
    );
    roomSnapshotCache.invalidate(roomID);

    const members = await listRoomMembers(roomID);
    publishNotificationToUsers(
      members.map((m) => m.UserID).filter(Boolean),
      { type: "room.closed", roomID },
      "social"
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/room/:roomID/close error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/room/byHost/:hostID", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const hostID = String(req.params.hostID || "").trim();
    if (!hostID) return res.status(400).json({ error: "Missing hostID" });
    if (!(await canViewSection(req, hostID, "liveRoom"))) {
      return res.json({ ok: true, item: null });
    }

    const { meta, rows } = await getRoomSnapshot(hostID);
    if (!meta || meta.Active !== true) {
      return res.json({ ok: true, item: null });
    }

    return res.json({ ok: true, item: meta, memberCount: rows.length });
  } catch (e) {
    console.error("GET /api/room/byHost error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/room/:roomID/scramble", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    const hostID = String(req.body?.hostID || "").trim();
    const index = Number(req.body?.index);
    const scramble = String(req.body?.scramble || "").trim();
    const event = normalizeRoomEvent(req.body?.event);
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });
    if (!Number.isFinite(index) || index < 0) {
      return res.status(400).json({ error: "Missing/invalid index" });
    }
    if (!scramble) return res.status(400).json({ error: "Missing scramble" });

    const meta = await getRoomMeta(roomID);
    if (!meta || meta.Active !== true) {
      return res.status(404).json({ error: "Room not active" });
    }
    if (meta.HostID !== hostID) {
      return res.status(403).json({ error: "Only the host can publish scrambles" });
    }

    const ts = nowIso();
    const previousEvent = meta.Event;
    const eventChanged = previousEvent !== event;

    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          PK: `ROOM#${roomID}`,
          SK: `SCRAMBLE#${String(index).padStart(8, "0")}`,
          ItemType: "ROOMSCRAMBLE",
          RoomID: roomID,
          Index: index,
          Event: event,
          Scramble: scramble,
          CreatedAt: ts,
        },
      })
    );
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `ROOM#${roomID}`, SK: "META" },
        UpdateExpression: "SET HostIndex = :index, Event = :event, UpdatedAt = :updated",
        ExpressionAttributeValues: { ":index": index, ":event": event, ":updated": ts },
      })
    );
    roomSnapshotCache.invalidate(roomID);

    const { rows } = await getRoomSnapshot(roomID);
    const memberIDs = rows.map((row) => row.userID).filter(Boolean);

    publishNotificationToUsers(
      memberIDs,
      {
        type: "room.scramble",
        roomID,
        index,
        event,
        scramble,
        ...(eventChanged ? { eventChanged: true, previousEvent, changeIndex: index } : {}),
      },
      "social"
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/room/:roomID/scramble error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/room/:roomID/join", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    const userID = String(req.body?.userID || "").trim();
    const name = String(req.body?.name || userID).trim();
    const color = String(req.body?.color || "").trim();
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });
    if (!userID) return res.status(400).json({ error: "Missing userID" });

    const snapshot = await getRoomSnapshot(roomID);
    const meta = snapshot.meta;
    if (!meta || meta.Active !== true) {
      return res.status(404).json({ error: "Room not active" });
    }
    // Rooms are keyed by host, so roomID is the host's userID.
    if (!(await canViewSection(req, roomID, "liveRoom"))) {
      return res.status(403).json({ error: "This live room is private", code: "PRIVATE", section: "liveRoom" });
    }
    if (
      userID !== meta.HostID &&
      !hasPlaceFor(snapshot.rows.map((row) => row.userID), userID, MAX_ROOM_MEMBERS)
    ) {
      return res.status(409).json({
        error: `This live room is full (${MAX_ROOM_MEMBERS} max)`,
        code: "ROOM_FULL",
      });
    }

    const ts = nowIso();
    const memberItem = {
      PK: `ROOM#${roomID}`,
      SK: `MEMBER#${userID}`,
      ItemType: "ROOMMEMBER",
      RoomID: roomID,
      UserID: userID,
      Name: name,
      Color: color,
      Role: userID === meta.HostID ? "HOST" : "MEMBER",
      CurrentIndex: -1,
      LastTime: null,
      JoinedAt: ts,
      UpdatedAt: ts,
    };
    await ddb.send(new PutCommand({ TableName: TABLE, Item: memberItem }));

    // The snapshot may predate this join; put the joiner's fresh row in so
    // they see themselves straight away. Everyone else sees them within a
    // second, without a burst of joins forcing a reload per join.
    const rows = sortLeaderboardRows([
      ...snapshot.rows.filter((row) => row.userID !== userID),
      toLeaderboardRow(memberItem),
    ]);

    return res.json({
      ok: true,
      item: meta,
      scrambles: snapshot.scrambles,
      ...buildLeaderboardView(rows, { viewerID: userID }),
    });
  } catch (e) {
    console.error("POST /api/room/:roomID/join error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/room/:roomID/leave", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    const userID = String(req.body?.userID || "").trim();
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });
    if (!userID) return res.status(400).json({ error: "Missing userID" });

    await ddb.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { PK: `ROOM#${roomID}`, SK: `MEMBER#${userID}` },
      })
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/room/:roomID/leave error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/room/:roomID/solve", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    const userID = String(req.body?.userID || "").trim();
    const index = Number(req.body?.index);
    const time = req.body?.time ?? null;
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });
    if (!userID) return res.status(400).json({ error: "Missing userID" });
    if (!Number.isFinite(index)) return res.status(400).json({ error: "Missing/invalid index" });

    const ts = nowIso();
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `ROOM#${roomID}`, SK: `MEMBER#${userID}` },
        UpdateExpression: "SET CurrentIndex = :index, LastTime = :time, UpdatedAt = :updated",
        ExpressionAttributeValues: { ":index": index, ":time": time, ":updated": ts },
        ConditionExpression: "attribute_exists(PK)",
      })
    );

    return res.json({ ok: true });
  } catch (e) {
    if (e?.name === "ConditionalCheckFailedException") {
      return res.status(404).json({ error: "Not a member of this room" });
    }
    console.error("POST /api/room/:roomID/solve error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/room/:roomID/state", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    const fromIndex = Math.max(0, Number(req.query?.fromIndex) || 0);
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });

    const { meta, scrambles, rows } = await getRoomSnapshot(roomID);
    if (!meta) return res.status(404).json({ error: "Room not found" });

    return res.json({
      ok: true,
      item: meta,
      scrambles: scrambles.filter((s) => s.index >= fromIndex),
      ...buildLeaderboardView(rows, { viewerID: req.auth?.userID }),
      pollAfterMs: spectatorPollMs(rows.length),
    });
  } catch (e) {
    console.error("GET /api/room/:roomID/state error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/room/:roomID/leaderboard", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const roomID = String(req.params.roomID || "").trim();
    if (!roomID) return res.status(400).json({ error: "Missing roomID" });

    // Full list (only the host polls this, every few seconds), from the same
    // snapshot spectators share.
    const { rows } = await getRoomSnapshot(roomID);
    return res.json({ ok: true, leaderboard: rows, memberCount: rows.length });
  } catch (e) {
    console.error("GET /api/room/:roomID/leaderboard error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- MESSAGES --------------------
app.post("/api/conversation", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const conversationType = normalizeConversationType(req.body?.conversationType);
    const memberIDs = normalizeMemberIDs(req.body?.memberIDs);
    const createdBy = String(req.body?.createdBy || "").trim();
    const providedConversationID = String(req.body?.conversationID || "").trim();
    const name = String(req.body?.name || "").trim();

    if (memberIDs.length < 2) {
      return res.status(400).json({ error: "conversation requires at least 2 members" });
    }
    if (!memberIDs.includes(req.auth.userID) && !req.auth.isAdmin) {
      return res.status(403).json({ error: "You must be a member of the conversation you create" });
    }

    if (conversationType === "DM" && memberIDs.length !== 2) {
      return res.status(400).json({ error: "DM conversations require exactly 2 members" });
    }

    const sortedMembers = [...memberIDs].sort();
    const conversationID =
      providedConversationID ||
      (conversationType === "DM"
        ? sortedMembers.join("#")
        : `GROUP#${Date.now().toString(36)}#${Math.random().toString(36).slice(2, 8)}`);

    const existing = await getConversationMeta(conversationID);
    if (existing) {
      const members = await listConversationMembers(conversationID);
      return res.json({ ok: true, item: existing, members, existed: true });
    }

    if (memberIDs.length > MAX_GROUP_MEMBERS) {
      return res.status(400).json({
        error: `Groups can have at most ${MAX_GROUP_MEMBERS} members`,
        code: "GROUP_FULL",
      });
    }

    const unreachable = await listUnreachableMembers(req, memberIDs);
    if (unreachable.length) return sendUnreachable(res, unreachable);

    const created = await createConversationRecords({
      conversationID,
      conversationType,
      memberIDs: sortedMembers,
      name,
      createdBy: createdBy || sortedMembers[0],
    });

    return res.json({ ok: true, item: created.meta, members: created.members, existed: false });
  } catch (e) {
    console.error("POST /api/conversation error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/conversations/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const userID = String(req.params.userID || "").trim();
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  try {
    const limitRaw = Number(req.query?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 100;
    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `USER#${userID}`,
          ":pfx": "CONVO#",
        },
      })
    );

    const items = (out.Items || [])
      .sort((a, b) =>
        String(b.LastMessageAt || b.UpdatedAt || "").localeCompare(
          String(a.LastMessageAt || a.UpdatedAt || "")
        )
      )
      .slice(0, limit);

    // Shared-session stats are kept once, on each conversation's META, not
    // copied onto every member's row. Older rows may still hold a stale copy,
    // so META's always wins; a failed lookup just leaves the stats out.
    try {
      const metas = await batchGetItems(
        items
          .map((item) => String(item?.ConversationID || "").trim())
          .filter(Boolean)
          .map((cid) => ({ PK: `CONVO#${cid}`, SK: "META" })),
        { projection: "PK, SharedStats" }
      );
      const statsByConversation = new Map(
        metas.map((meta) => [String(meta.PK || "").slice("CONVO#".length), meta.SharedStats || null])
      );
      items.forEach((item) => {
        const cid = String(item?.ConversationID || "").trim();
        item.SharedStats = statsByConversation.get(cid) || item.SharedStats || null;
      });
    } catch (statsErr) {
      console.error("GET /api/conversations shared stats lookup failed:", statsErr?.name || statsErr);
    }

    return res.json({ ok: true, items });
  } catch (e) {
    console.error("GET /api/conversations error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/message", async (req, res) => {
  if (!requirePkSk(res)) return;

  const conversationID = String(req.body?.conversationID || "").trim();
  const senderID = String(req.body?.senderID || "").trim();
  const text = String(req.body?.text ?? "");
  const note = String(req.body?.note ?? "");
  const postType = req.body?.postType ?? null;
  const solveList = Array.isArray(req.body?.solveList) ? req.body.solveList : [];
  const statShare = req.body?.statShare ?? null;
  const messageType = req.body?.messageType ?? null;

  if (!conversationID) return res.status(400).json({ error: "Missing conversationID" });
  if (!senderID) return res.status(400).json({ error: "Missing senderID" });

  try {
    let meta = await getConversationMeta(conversationID);
    let members = [];

    if (!meta) {
      // A first message creates the chat, so it needs the same check.
      const dmMembers = parseLegacyDmConversationID(conversationID) || [];
      if (dmMembers.includes(senderID)) {
        const unreachable = await listUnreachableMembers(req, dmMembers);
        if (unreachable.length) return sendUnreachable(res, unreachable);
      }
      const legacy = await ensureLegacyConversationRecords(conversationID, senderID);
      meta = legacy.meta;
      members = legacy.members;
    } else {
      members = await listConversationMembers(conversationID);
    }

    if (!meta) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const senderIsMember = members.some((member) => member?.UserID === senderID);
    if (!senderIsMember) {
      return res.status(403).json({ error: "Sender is not a member of this conversation" });
    }

    // Shared-session updates/joins name the player inside the text, and every
    // reader (this server and the clients) attributes the result to that name,
    // so it must be the sender.
    const embeddedActorID = getSharedMessageActorID(text);
    if (embeddedActorID && embeddedActorID !== senderID && !req.auth?.isAdmin) {
      return res.status(403).json({
        error: "Shared session updates can only be posted for yourself",
        code: "FORBIDDEN",
      });
    }

    const timestamp = nowIso();
    const item = {
      PK: `CONVO#${conversationID}`,
      // Suffix keeps two messages sent in the same millisecond from sharing a
      // key (and the second silently replacing the first).
      SK: `MSG#${timestamp}#${crypto.randomUUID().slice(0, 8)}`,
      ItemType: "MESSAGE",
      SenderID: senderID,
      Text: text,
      Note: note,
      MessageType: messageType,
      PostType: postType,
      SolveList: solveList,
      StatShare: statShare,
      CreatedAt: timestamp,
      UpdatedAt: timestamp,
    };

    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: item,
        ConditionExpression: "attribute_not_exists(SK)",
      })
    );
    // The message is saved at this point. Shared-run bookkeeping and the
    // conversation list are secondary: if they fail, log it and still answer
    // 200 and push the message to everyone, rather than leaving the sender to
    // retry something that already worked and live viewers waiting for a poll.
    try {
      await processSharedMessageEffects({
        conversationID,
        text,
        memberIDs: members.map((member) => member?.UserID).filter(Boolean),
        timestamp,
      });
    } catch (effectErr) {
      console.error("POST /api/message shared-run effects failed:", {
        conversationID,
        text: String(text || "").slice(0, 200),
        error: effectErr?.name || effectErr?.message || effectErr,
      });
    }
    // Per-solve shared updates are hidden in chat, so they don't change the
    // preview or order of the conversation list; skipping them saves a write
    // per member on every solve.
    if (!String(text || "").startsWith("[sharedUpdate]")) {
      try {
        await touchConversationActivity({
          conversationID,
          meta,
          members,
          timestamp,
          preview: text,
        });
      } catch (touchErr) {
        console.error("POST /api/message conversation activity update failed:", {
          conversationID,
          error: touchErr?.name || touchErr?.message || touchErr,
        });
      }
    }

    publishNotificationToUsers(
      members.map((member) => member?.UserID).filter(Boolean),
      {
        type: "message.created",
        conversationID,
        conversation: {
          conversationID,
          conversationType: normalizeConversationType(meta?.ConversationType),
          name: String(meta?.Name || "").trim(),
          memberIDs: members.map((member) => member?.UserID).filter(Boolean),
          lastMessageAt: timestamp,
          lastMessagePreview: String(text || "").slice(0, 280),
        },
        message: buildNotificationMessage(item),
      }
    );

    return res.json({ ok: true, item, conversation: { ...meta, LastMessageAt: timestamp } });
  } catch (e) {
    console.error("POST /api/message error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// The conversation's shared-session stats (kept on META only), for refreshing
// the chat header without reloading the whole conversation list.
app.get("/api/conversation/:conversationID/shared-stats", async (req, res) => {
  if (!requirePkSk(res)) return;

  const conversationID = String(req.params.conversationID || "").trim();
  const viewerID = req.auth.userID;
  if (!conversationID) return res.status(400).json({ error: "Missing conversationID" });

  try {
    const [meta, membership] = await Promise.all([
      getConversationMeta(conversationID),
      ddb.send(
        new GetCommand({
          TableName: TABLE,
          Key: { PK: `CONVO#${conversationID}`, SK: `MEMBER#${viewerID}` },
        })
      ),
    ]);
    if (!meta) return res.status(404).json({ error: "Conversation not found" });
    if (!membership.Item && !req.auth.isAdmin) {
      return res.status(403).json({ error: "User is not a member of this conversation" });
    }
    return res.json({ ok: true, conversationID, sharedStats: meta.SharedStats || createEmptySharedStats() });
  } catch (e) {
    console.error("GET /api/conversation/:id/shared-stats error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/messages/:conversationID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const conversationID = String(req.params.conversationID || "").trim();
  const viewerID = req.auth.userID;
  if (!conversationID) return res.status(400).json({ error: "Missing conversationID" });

  try {
    const limitRaw = Number(req.query?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 100;
    let cursor = null;

    if (req.query?.cursor) {
      try {
        cursor = JSON.parse(Buffer.from(String(req.query.cursor), "base64url").toString("utf8"));
      } catch (err) {
        return res.status(400).json({ error: "Invalid cursor" });
      }
    }

    let meta = await getConversationMeta(conversationID);
    let members = [];

    if (!meta) {
      const dmMembers = parseLegacyDmConversationID(conversationID) || [];
      if (dmMembers.includes(viewerID)) {
        const unreachable = await listUnreachableMembers(req, dmMembers);
        if (unreachable.length) return sendUnreachable(res, unreachable);
      }
      const legacy = await ensureLegacyConversationRecords(conversationID, viewerID);
      meta = legacy.meta;
      members = legacy.members;
    } else {
      members = await listConversationMembers(conversationID);
    }

    if (!meta) {
      return res.status(404).json({ error: "Conversation not found" });
    }
    const viewerIsMember = members.some((member) => member?.UserID === viewerID);
    if (!viewerIsMember && !req.auth.isAdmin) {
      return res.status(403).json({ error: "User is not a member of this conversation" });
    }

    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `CONVO#${conversationID}`,
          ":pfx": "MSG#",
        },
        ConsistentRead: true,
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: cursor || undefined,
      })
    );

    const items = (out.Items || [])
      .slice()
      .reverse()
      .map((it) => ({
        sender: it.SenderID,
        text: it.Text,
        note: it.Note ?? "",
        timestamp: it.CreatedAt,
        messageType: it.MessageType || null,
        postType: it.PostType || null,
        solveList: Array.isArray(it.SolveList) ? it.SolveList : [],
        statShare: it.StatShare ?? null,
      }));

    const nextCursor = out.LastEvaluatedKey
      ? Buffer.from(JSON.stringify(out.LastEvaluatedKey), "utf8").toString("base64url")
      : null;

    return res.json({
      ok: true,
      items,
      conversation: meta,
      nextCursor,
      hasMore: !!out.LastEvaluatedKey,
    });
  } catch (e) {
    console.error("GET /api/messages error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- GROUP POSTS --------------------
app.post("/api/groupPost", async (req, res) => {
  if (!requirePkSk(res)) return;

  try {
    const groupID = normalizeGroupID(req.body?.groupID || "");
    const authorID = String(req.body?.authorID || "").trim();
    const authorName = String(req.body?.authorName || "").trim();

    if (!groupID) return res.status(400).json({ error: "Missing groupID" });
    if (!authorID) return res.status(400).json({ error: "Missing authorID" });

    const isMember = await isUserInGroup(groupID, authorID);
    if (!isMember) {
      return res.status(403).json({ error: "Author is not a member of this group" });
    }

    const timestamp = nowIso();
    const item = {
      PK: `GROUP#${groupID}`,
      SK: `POST#${timestamp}`,
      ItemType: "POST",
      PostOwnerType: "GROUP",
      GroupID: groupID,
      AuthorID: authorID,
      AuthorName: authorName || authorID,
      PostType: req.body?.postType ?? "solve",
      Note: req.body?.note ?? "",
      Event: req.body?.event ?? "",
      SolveList: req.body?.solveList ?? [],
      StatShare: req.body?.statShare ?? null,
      Comments: [],
      CreatedAt: timestamp,
      UpdatedAt: timestamp,
    };

    await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
    const members = await listGroupMembers(groupID);
    const payload = await buildGroupPostNotificationPayload(item, groupID, authorID);
    publishNotificationToUsers(
      members.map((member) => member?.UserID).filter(Boolean),
      payload
    );
    return res.json({ ok: true, item });
  } catch (e) {
    console.error("POST /api/groupPost error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.get("/api/groupPosts/:groupID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const groupID = normalizeGroupID(req.params.groupID || "");
  const viewerID = req.auth.userID;

  if (!groupID) return res.status(400).json({ error: "Missing groupID" });

  try {
    const limitRaw = Number(req.query?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50;
    if (!req.auth.isAdmin) {
      const isMember = await isUserInGroup(groupID, viewerID);
      if (!isMember) {
        return res.status(403).json({ error: "User is not a member of this group" });
      }
    }

    const out = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: {
          ":pk": `GROUP#${groupID}`,
          ":pfx": "POST#",
        },
        ScanIndexForward: false,
        Limit: limit,
      })
    );

    return res.json({ ok: true, items: out.Items || [] });
  } catch (e) {
    console.error("GET /api/groupPosts error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

app.post("/api/groupPostComments/:groupID/:timestamp", async (req, res) => {
  if (!requirePkSk(res)) return;

  const groupID = normalizeGroupID(req.params.groupID || "");
  const timestamp = String(req.params.timestamp || "").trim();
  if (!groupID) return res.status(400).json({ error: "Missing groupID" });
  if (!timestamp) return res.status(400).json({ error: "Missing timestamp" });

  try {
    const built = await buildServerComment(req);
    if (built.error) return res.status(400).json({ error: built.error });

    const isMember = await isUserInGroup(groupID, req.auth.userID);
    if (!isMember && !req.auth.isAdmin) {
      return res.status(403).json({ error: "User is not a member of this group" });
    }

    const { comments } = await appendCommentToPost(
      { PK: `GROUP#${groupID}`, SK: `POST#${timestamp}` },
      built.comment
    );
    if (!comments) {
      return res.status(404).json({ error: "Post not found or comment limit reached" });
    }

    const members = await listGroupMembers(groupID);
    publishNotificationToUsers(
      members.map((member) => member?.UserID).filter(Boolean),
      {
        type: "post.comments.updated",
        scope: "GROUP",
        groupID,
        timestamp,
        comments,
        updatedAt: nowIso(),
      }
    );

    return res.json({ ok: true, comment: built.comment, comments });
  } catch (e) {
    console.error("POST /api/groupPostComments error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.delete("/api/groupPost/:groupID/:timestamp/:userID", async (req, res) => {
  if (!requirePkSk(res)) return;

  const groupID = normalizeGroupID(req.params.groupID || "");
  const timestamp = String(req.params.timestamp || "").trim();
  const userID = String(req.params.userID || "").trim();

  if (!groupID) return res.status(400).json({ error: "Missing groupID" });
  if (!timestamp) return res.status(400).json({ error: "Missing timestamp" });
  if (!userID) return res.status(400).json({ error: "Missing userID" });

  try {
    const out = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: `GROUP#${groupID}`, SK: `POST#${timestamp}` },
        ConsistentRead: true,
      })
    );

    const post = out.Item || null;
    if (!post) return res.status(404).json({ error: "Group post not found" });
    if (String(post.AuthorID || "").trim() !== userID) {
      return res.status(403).json({ error: "Only the post author can delete this group post" });
    }

    await ddb.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { PK: `GROUP#${groupID}`, SK: `POST#${timestamp}` },
      })
    );

    const members = await listGroupMembers(groupID);
    publishNotificationToUsers(
      members.map((member) => member?.UserID).filter(Boolean),
      {
        type: "post.deleted",
        scope: "GROUP",
        groupID,
        timestamp,
      }
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/groupPost error:", e);
    return res.status(500).json({ error: e?.message || "Server error" });
  }
});

// -------------------- SEARCH AND GROUPS (clubs) --------------------
registerClubRoutes({
  app,
  ddb,
  table: TABLE,
  peopleDirectory,
  getCachedUserProfile,
  queryAllPages,
  batchGetItems,
  deleteItemsByKey,
  mapWithConcurrency,
  buildServerComment,
  appendCommentToPost,
  sendServerError,
});

// Express 4 doesn't catch async handler rejections, and Node treats an
// unhandled rejection as fatal — one bad request used to take the whole API
// down silently. Log it and keep serving.
process.on("unhandledRejection", (reason) => {
  console.error(`[${new Date().toISOString()}] Unhandled rejection:`, reason);
});

app.listen(port, () => {
  console.log(`PTS API running on http://localhost:${port}`);
  console.log(`Dynamo region=${REGION}, table=${TABLE}, pk/sk=${USE_PK_SK}`);
  // Background imports interrupted by a restart or deploy carry on.
  setTimeout(resumeQueuedImports, 3000);
  setInterval(resumeQueuedImports, 5 * 60 * 1000).unref();
});
