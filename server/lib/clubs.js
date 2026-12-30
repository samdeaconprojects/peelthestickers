// Groups people join and leave (posts, competitions, members). They are called
// "clubs" in the code and the API because GROUP# already means group chats and
// stream rooms (/api/group...). The app calls these "Groups".
//
// Items:
//   CLUB#<id>  META                     the group
//   CLUB#<id>  MEMBER#<userID>          Role OWNER | ADMIN | MEMBER
//   CLUB#<id>  BAN#<userID>             removed by an admin, can't rejoin
//   CLUB#<id>  POST#<time>#<rand>       posts, comments inside
//   CLUB#<id>  COMP#<compID>            competitions, scrambles inside
//   CLUB#<id>  RESULT#<compID>#<userID> one entrant's attempts
//   CLUBDIR    CLUB#<id>                search card, public groups only
//   USER#<id>  CLUB#<id>                the groups a user is in
//
// This file is the rules; clubRoutes.js does the reading and writing.

const { getTrimCountForWindow } = require("./ptsCore");

const ROLES = ["MEMBER", "ADMIN", "OWNER"];
const NAME_MAX = 50;
const ABOUT_MAX = 500;
const TITLE_MAX = 80;
const COMP_MIN_MS = 10 * 60 * 1000;
const COMP_MAX_MS = 60 * 24 * 60 * 60 * 1000;
const ATTEMPT_MAX_MS = 2 * 60 * 60 * 1000;

// kind: how the attempts turn into one result.
const COMP_FORMATS = {
  single: { attempts: 1, kind: "best" },
  bo3: { attempts: 3, kind: "best" },
  mo3: { attempts: 3, kind: "mean" },
  ao5: { attempts: 5, kind: "average" },
  ao12: { attempts: 12, kind: "average" },
};

const COMP_EVENTS = new Set([
  "222", "333", "444", "555", "666", "777", "333OH", "333BLD",
  "CLOCK", "MEGAMINX", "PYRAMINX", "SKEWB", "SQ1", "FTO",
]);

function roleRank(role) {
  return ROLES.indexOf(String(role || ""));
}

function isAdminRole(role) {
  return roleRank(role) >= 1;
}

// Changing or removing someone needs a higher role than theirs.
function outranks(role, otherRole) {
  return isAdminRole(role) && roleRank(role) > roleRank(otherRole);
}

function cleanText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

// Fields from a create or edit form. partial: only the ones that were sent.
function parseClubFields(body = {}, { partial = false } = {}) {
  const fields = {};
  if (!partial || "name" in body) {
    const name = cleanText(body.name, NAME_MAX).replace(/\s+/g, " ");
    if (name.length < 3) return { error: "Group names need at least 3 characters" };
    fields.Name = name;
  }
  if (!partial || "about" in body) fields.About = cleanText(body.about, ABOUT_MAX);
  if (!partial || "color" in body) {
    fields.Color = /^#[0-9a-f]{6}$/i.test(String(body.color || "")) ? String(body.color) : "#5DA9FF";
  }
  if (!partial || "visibility" in body) {
    // Anything that isn't clearly public is private.
    fields.Visibility = body.visibility === "public" ? "public" : "private";
  }
  if (!partial || "compCreators" in body) {
    fields.CompCreators = body.compCreators === "members" ? "members" : "admins";
  }
  return { fields };
}

// Whether someone may read a group's posts, members and competitions.
function canReadClub(club, role) {
  return !!club && (club.Visibility === "public" || roleRank(role) >= 0);
}

function canCreateComp(club, role) {
  return isAdminRole(role) || (roleRank(role) >= 0 && club?.CompCreators === "members");
}

function parseCompFields(body = {}, now = Date.now()) {
  const title = cleanText(body.title, TITLE_MAX);
  if (!title) return { error: "Give the competition a name" };
  const event = String(body.event || "").trim().toUpperCase();
  if (!COMP_EVENTS.has(event)) return { error: "That event can't be used in a competition" };
  const format = String(body.format || "");
  if (!Object.prototype.hasOwnProperty.call(COMP_FORMATS, format)) return { error: "Unknown format" };
  const scrambles = (Array.isArray(body.scrambles) ? body.scrambles : []).map((s) => cleanText(s, 1500));
  if (scrambles.length !== COMP_FORMATS[format].attempts || scrambles.some((s) => !s)) {
    return { error: "The scrambles don't match the format" };
  }
  const durationMs = Number(body.durationMs);
  if (!Number.isFinite(durationMs) || durationMs < COMP_MIN_MS || durationMs > COMP_MAX_MS) {
    return { error: "Competitions can run from 10 minutes to 60 days" };
  }
  return {
    fields: {
      Title: title,
      Event: event,
      Format: format,
      Scrambles: scrambles,
      StartsAt: new Date(now).toISOString(),
      EndsAt: new Date(now + durationMs).toISOString(),
    },
  };
}

function parsePenalty(value) {
  const raw = String(value || "").trim().toUpperCase();
  return raw === "+2" || raw === "DNF" ? raw : null;
}

function attemptFinalMs(attempt) {
  if (!attempt || attempt.Penalty === "DNF") return Infinity;
  return Number(attempt.Ms) + (attempt.Penalty === "+2" ? 2000 : 0);
}

// { done, result, best } with result/best in ms, "DNF", or null (none yet).
function computeCompResult(format, attempts = []) {
  const spec = COMP_FORMATS[format];
  const times = attempts.map(attemptFinalMs);
  const bestMs = times.length ? Math.min(...times) : null;
  const best = bestMs === null ? null : Number.isFinite(bestMs) ? bestMs : "DNF";
  if (!spec || times.length < spec.attempts) return { done: false, result: null, best };
  if (spec.kind === "best") return { done: true, result: best, best };

  const trim = spec.kind === "average" ? getTrimCountForWindow(times.length) : 0;
  const counted = [...times].sort((a, b) => a - b).slice(trim, times.length - trim);
  const sum = counted.reduce((a, b) => a + b, 0);
  return { done: true, result: Number.isFinite(sum) ? Math.round(sum / counted.length) : "DNF", best };
}

// Finished entries by result then best single, DNF results after them, people
// still solving last. Equal results share a place.
function rankResults(format, items = []) {
  const sortable = (v) => (typeof v === "number" ? v : Infinity);
  const cmp = (a, b) => {
    const x = sortable(a);
    const y = sortable(b);
    return x === y ? 0 : x < y ? -1 : 1;
  };
  const rows = items.map((item) => {
    const attempts = Array.isArray(item.Attempts) ? item.Attempts : [];
    return {
      userID: item.UserID,
      attempts: attempts.map((a) => ({ ms: a.Ms, penalty: a.Penalty || null })),
      ...computeCompResult(format, attempts),
    };
  });
  const order = (a, b) =>
    Number(b.done) - Number(a.done) ||
    (a.done ? cmp(a.result, b.result) || cmp(a.best, b.best) : b.attempts.length - a.attempts.length);
  rows.sort((a, b) => order(a, b) || String(a.userID).localeCompare(String(b.userID)));
  rows.forEach((row, i) => {
    if (!row.done || row.result === "DNF") row.place = null;
    else row.place = i > 0 && order(rows[i - 1], row) === 0 ? rows[i - 1].place : i + 1;
  });
  return rows;
}

module.exports = {
  ROLES,
  COMP_FORMATS,
  ATTEMPT_MAX_MS,
  roleRank,
  isAdminRole,
  outranks,
  parseClubFields,
  canReadClub,
  canCreateComp,
  parseCompFields,
  parsePenalty,
  computeCompResult,
  rankResults,
};
