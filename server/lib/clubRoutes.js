// Search and groups: /api/search and /api/clubs/*. See clubs.js for the items
// and the rules. The signed-in user always comes from req.auth, never the body.
//
// A private group answers non-members exactly like one that doesn't exist, so
// its name, size and existence never leak. The exception is someone holding
// its invite code, who sees the card they need to decide whether to join.

const crypto = require("crypto");
const { GetCommand, PutCommand, UpdateCommand, DeleteCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { buildViewerAccess, getFollowing, profileUserID, toPersonCard } = require("./visibility");
const { createRateLimiter, rateLimitMiddleware } = require("./rateLimit");
const { MIN_QUERY_LENGTH, normalizeQuery, searchKey } = require("./peopleSearch");
const {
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
  rankResults,
} = require("./clubs");

const DIR_PK = "CLUBDIR";
const DIR_CACHE_MS = 15000;
const PEOPLE_LIMIT = 20;
const CLUBS_LIMIT = 30;
const MEMBERS_PAGE = 60;
// A group's picture is a grid of up to 9 of its members' profile puzzles.
const PICTURE_MEMBERS = 9;
const PICTURE_CANDIDATES = 50;
const PICTURE_CACHE_MS = 60000;
const POSTS_PAGE = 20;
const COMPS_LIMIT = 50;
const NOTE_MAX = 2000;
const POST_JSON_MAX = 200 * 1024;
const MAX_CLUB_MEMBERS = Math.max(1, Number(process.env.PTS_MAX_CLUB_MEMBERS) || 1000);
const MAX_CLUBS_PER_USER = 50;

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const notFound = () => new HttpError(404, "Group not found", "NOT_FOUND");

const isConditionFailed = (e) => e?.name === "ConditionalCheckFailedException";
const nowIso = () => new Date().toISOString();
const newInviteCode = () => crypto.randomBytes(9).toString("base64url");
// Starts with the time so competitions and posts sort by when they were made.
const newSortableID = () => `${Date.now().toString(36)}${crypto.randomBytes(4).toString("hex")}`;

function sameSecret(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

function registerClubRoutes({
  app,
  ddb,
  table,
  peopleDirectory,
  getCachedUserProfile,
  queryAllPages,
  batchGetItems,
  deleteItemsByKey,
  mapWithConcurrency,
  buildServerComment,
  appendCommentToPost,
  sendServerError,
}) {
  const clubPK = (id) => `CLUB#${id}`;
  const get = async (PK, SK, consistent = true) =>
    (await ddb.send(new GetCommand({ TableName: table, Key: { PK, SK }, ConsistentRead: consistent }))).Item || null;
  const put = (Item, extra = {}) => ddb.send(new PutCommand({ TableName: table, Item, ...extra }));
  const del = (PK, SK) => ddb.send(new DeleteCommand({ TableName: table, Key: { PK, SK } }));
  const listPrefix = (PK, prefix) =>
    queryAllPages({
      TableName: table,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
      ExpressionAttributeValues: { ":pk": PK, ":pfx": prefix },
      ConsistentRead: true,
    });

  // -------------------- Directory of public groups --------------------
  let directory = { items: [], expiresAt: 0 };
  const dropDirectory = () => {
    directory.expiresAt = 0;
  };
  async function publicClubs() {
    if (directory.expiresAt <= Date.now()) {
      directory = { items: await listPrefix(DIR_PK, "CLUB#"), expiresAt: Date.now() + DIR_CACHE_MS };
    }
    return directory.items;
  }

  function directoryItem(club) {
    return {
      PK: DIR_PK,
      SK: clubPK(club.ClubID),
      ItemType: "CLUBCARD",
      ClubID: club.ClubID,
      Name: club.Name,
      About: club.About || "",
      Color: club.Color,
      Visibility: "public",
      MemberCount: club.MemberCount || 0,
      LastActivityAt: club.LastActivityAt || club.CreatedAt,
    };
  }

  // Keeps the search card in step with the group: written while it is public,
  // removed the moment it isn't.
  async function syncDirectory(club) {
    if (club.Visibility === "public") await put(directoryItem(club));
    else await del(DIR_PK, clubPK(club.ClubID));
    dropDirectory();
  }

  const toCard = (item) => ({
    id: item.ClubID,
    name: item.Name,
    about: item.About || "",
    color: item.Color || "#5DA9FF",
    visibility: item.Visibility === "public" ? "public" : "private",
    memberCount: Number(item.MemberCount) || 0,
    lastActivityAt: item.LastActivityAt || null,
  });

  // -------------------- Group pictures --------------------
  const byRank = (a, b) =>
    roleRank(b.Role) - roleRank(a.Role) || String(a.JoinedAt).localeCompare(String(b.JoinedAt));

  const pictureIDs = new Map(); // clubID -> { ids, expiresAt }
  async function pictureCandidates(id) {
    const cached = pictureIDs.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.ids;
    const out = await ddb.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: { ":pk": clubPK(id), ":pfx": "MEMBER#" },
        ConsistentRead: true,
        Limit: PICTURE_CANDIDATES,
      })
    );
    const ids = (out.Items || []).sort(byRank).map((m) => m.UserID);
    if (pictureIDs.size >= 5000) pictureIDs.clear();
    pictureIDs.set(id, { ids, expiresAt: Date.now() + PICTURE_CACHE_MS });
    return ids;
  }

  // Outsiders only see members whose "Groups" setting lets them, as in the
  // member list.
  async function pictureOf(id, viewerID, isMember) {
    const ids = await pictureCandidates(id);
    const viewer = isMember ? null : await getCachedUserProfile(viewerID);
    const shown = [];
    for (let i = 0; i < ids.length && shown.length < PICTURE_MEMBERS; i += PICTURE_MEMBERS) {
      const profiles = await Promise.all(ids.slice(i, i + PICTURE_MEMBERS).map((x) => getCachedUserProfile(x)));
      shown.push(...profiles.filter((p) => p && (isMember || buildViewerAccess(viewerID, p, viewer).canView.groups)));
    }
    return shown.slice(0, PICTURE_MEMBERS).map((p) => ({
      id: profileUserID(p),
      color: String(p.Color || "#2EC4B6"),
      profileEvent: String(p.ProfileEvent || "333"),
      profileScramble: String(p.ProfileScramble || ""),
    }));
  }

  const clubIDsOf = async (userID) => new Set((await listPrefix(`USER#${userID}`, "CLUB#")).map((m) => m.ClubID));

  const withPictures = (cards, viewerID, isMember) =>
    mapWithConcurrency(cards, 10, async (card) => ({
      ...card,
      memberProfiles: await pictureOf(card.id, viewerID, isMember(card)),
    }));

  // -------------------- Access --------------------
  async function loadClub(req) {
    const id = String(req.params.clubID || "").trim();
    if (!/^[a-z0-9]{6,40}$/.test(id)) throw notFound();
    const viewerID = req.auth.userID;
    const [club, member] = await Promise.all([
      get(clubPK(id), "META"),
      get(clubPK(id), `MEMBER#${viewerID}`),
    ]);
    if (!club) throw notFound();
    return { id, club, viewerID, role: member?.Role || null };
  }

  async function requireRead(req) {
    const ctx = await loadClub(req);
    if (!canReadClub(ctx.club, ctx.role) && !req.auth.isAdmin) throw notFound();
    return ctx;
  }

  async function requireMember(req) {
    const ctx = await requireRead(req);
    if (roleRank(ctx.role) < 0) throw new HttpError(403, "Join the group first", "NOT_MEMBER");
    return ctx;
  }

  async function requireAdminRole(req) {
    const ctx = await requireMember(req);
    if (!isAdminRole(ctx.role)) throw new HttpError(403, "Only the group's admins can do that", "FORBIDDEN");
    return ctx;
  }

  async function personCards(ids, viewerID) {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    const viewer = await getCachedUserProfile(viewerID);
    const profiles = await mapWithConcurrency(unique, 25, (id) => getCachedUserProfile(id));
    const cards = {};
    unique.forEach((id, i) => {
      cards[id] = profiles[i] ? toPersonCard(profiles[i], viewerID, viewer) : null;
    });
    return cards;
  }

  function route(handler) {
    return async (req, res) => {
      try {
        return res.json({ ok: true, ...(await handler(req, res)) });
      } catch (e) {
        if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code });
        console.error(`${req.method} ${req.route?.path || req.path} error:`, e);
        return sendServerError(res, e);
      }
    };
  }

  const limitPerUser = (name, max, windowMs) =>
    rateLimitMiddleware(createRateLimiter({ windowMs, max }), (req) => `${name}:${req.auth.userID}`);
  // Enough for typing, too slow to walk the whole user list.
  const searchLimit = limitPerUser("search", 90, 60000);
  const createLimit = limitPerUser("clubcreate", 10, 60 * 60000);
  const writeLimit = limitPerUser("clubwrite", 40, 60000);

  // -------------------- Search --------------------
  async function searchPeople(query, req) {
    const viewerID = req.auth.userID;
    const candidates = await peopleDirectory.search(query, 80);
    const viewer = await getCachedUserProfile(viewerID);
    const following = new Set(getFollowing(viewer));
    const profiles = await mapWithConcurrency(candidates, 25, (c) => getCachedUserProfile(c.id));
    const people = [];
    candidates.forEach((candidate, i) => {
      const profile = profiles[i];
      if (!profile || candidate.id === viewerID) return;
      const { canView } = buildViewerAccess(viewerID, profile, viewer);
      if (!canView.search) return;
      if (candidate.viaWca && !canView.wcaID) return;
      people.push({
        rank: candidate.rank - (following.has(candidate.id) ? 0.5 : 0),
        card: toPersonCard(profile, viewerID, viewer),
      });
    });
    return people
      .sort((a, b) => a.rank - b.rank)
      .slice(0, PEOPLE_LIMIT)
      .map((p) => p.card);
  }

  async function searchClubs(query) {
    const q = searchKey(query);
    const scored = [];
    for (const item of await publicClubs()) {
      const name = searchKey(item.Name);
      let score = 0;
      if (q) {
        if (name.startsWith(q)) score = 3;
        else if (name.includes(q)) score = 2;
        else if (q.length >= 3 && searchKey(item.About).includes(q)) score = 1;
        else continue;
      }
      scored.push({ item, score });
    }
    return scored
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.item.MemberCount || 0) - (a.item.MemberCount || 0) ||
          String(b.item.LastActivityAt || "").localeCompare(String(a.item.LastActivityAt || ""))
      )
      .slice(0, CLUBS_LIMIT)
      .map(({ item }) => toCard(item));
  }

  // No query: the public groups, biggest first. People are only ever listed in
  // answer to a query.
  app.get("/api/search", searchLimit, route(async (req) => {
    const query = normalizeQuery(req.query?.q);
    const viewerID = req.auth.userID;
    const [people, clubs, mine] = await Promise.all([
      query.length >= MIN_QUERY_LENGTH ? searchPeople(query, req) : [],
      searchClubs(query),
      clubIDsOf(viewerID),
    ]);
    return { query, people, clubs: await withPictures(clubs, viewerID, (club) => mine.has(club.id)) };
  }));

  // -------------------- Lists of groups --------------------
  async function clubsOf(userID) {
    const memberships = await listPrefix(`USER#${userID}`, "CLUB#");
    if (!memberships.length) return [];
    const metas = await batchGetItems(memberships.map((m) => ({ PK: m.SK, SK: "META" })));
    const roles = new Map(memberships.map((m) => [m.ClubID, m.Role]));
    return metas
      .map((meta) => ({ ...toCard(meta), role: roles.get(meta.ClubID) || "MEMBER" }))
      .sort((a, b) => String(b.lastActivityAt || "").localeCompare(String(a.lastActivityAt || "")));
  }

  const ownClubs = async (userID) => withPictures(await clubsOf(userID), userID, () => true);

  app.get("/api/clubs", route(async (req) => ({ clubs: await ownClubs(req.auth.userID) })));

  // The groups shown on someone's profile. Private ones appear only to people
  // who are in them too.
  app.get("/api/clubs/of/:memberID", route(async (req) => {
    const ownerID = String(req.params.memberID || "").trim();
    const viewerID = req.auth.userID;
    if (ownerID === viewerID) return { clubs: await ownClubs(ownerID) };
    const [owner, viewer] = await Promise.all([getCachedUserProfile(ownerID), getCachedUserProfile(viewerID)]);
    if (!owner || !buildViewerAccess(viewerID, owner, viewer).canView.groups) return { clubs: [], hidden: true };
    const mine = await clubIDsOf(viewerID);
    const clubs = (await clubsOf(ownerID))
      .filter((club) => club.visibility === "public" || mine.has(club.id))
      .map(({ role, ...club }) => club);
    return { clubs: await withPictures(clubs, viewerID, (club) => mine.has(club.id)) };
  }));

  // -------------------- Create, read, edit, delete --------------------
  const memberItem = (id, userID, role, ts) => ({
    PK: clubPK(id), SK: `MEMBER#${userID}`, ItemType: "CLUBMEMBER", ClubID: id, UserID: userID, Role: role, JoinedAt: ts,
  });
  const userClubItem = (id, userID, role, ts) => ({
    PK: `USER#${userID}`, SK: clubPK(id), ItemType: "USERCLUB", ClubID: id, Role: role, JoinedAt: ts,
  });

  async function assertRoomForAnotherClub(userID) {
    if ((await listPrefix(`USER#${userID}`, "CLUB#")).length >= MAX_CLUBS_PER_USER) {
      throw new HttpError(409, `You can be in up to ${MAX_CLUBS_PER_USER} groups`, "TOO_MANY_GROUPS");
    }
  }

  async function viewOf({ club, role, viewerID }) {
    return {
      club: {
        ...toCard(club),
        memberProfiles: await pictureOf(club.ClubID, viewerID, !!role),
        compCreators: club.CompCreators === "members" ? "members" : "admins",
        createdAt: club.CreatedAt,
        // Admins hand out invites, so only they see the code.
        inviteCode: isAdminRole(role) ? club.InviteCode : undefined,
      },
      viewer: { userID: viewerID, role, canCreateComp: canCreateComp(club, role) },
    };
  }

  app.post("/api/clubs", createLimit, route(async (req) => {
    const viewerID = req.auth.userID;
    const { fields, error } = parseClubFields(req.body);
    if (error) throw new HttpError(400, error);
    await assertRoomForAnotherClub(viewerID);
    const id = newSortableID();
    const ts = nowIso();
    const club = {
      PK: clubPK(id), SK: "META", ItemType: "CLUB", ClubID: id, ...fields,
      InviteCode: newInviteCode(), MemberCount: 1, CreatedBy: viewerID, CreatedAt: ts, LastActivityAt: ts,
    };
    await put(club, { ConditionExpression: "attribute_not_exists(PK)" });
    await put(memberItem(id, viewerID, "OWNER", ts));
    await put(userClubItem(id, viewerID, "OWNER", ts));
    await syncDirectory(club);
    return viewOf({ club, role: "OWNER", viewerID });
  }));

  app.get("/api/clubs/:clubID", route(async (req) => {
    const ctx = await loadClub(req);
    if (canReadClub(ctx.club, ctx.role) || req.auth.isAdmin) return viewOf(ctx);
    if (sameSecret(req.query?.invite, ctx.club.InviteCode)) {
      return {
        club: { ...toCard(ctx.club), memberProfiles: await pictureOf(ctx.id, ctx.viewerID, false) },
        viewer: { userID: ctx.viewerID, role: null, invited: true },
      };
    }
    throw notFound();
  }));

  async function updateMeta(id, fields) {
    const entries = Object.entries(fields);
    const out = await ddb.send(
      new UpdateCommand({
        TableName: table,
        Key: { PK: clubPK(id), SK: "META" },
        UpdateExpression: `SET ${entries.map((_, i) => `#f${i} = :v${i}`).join(", ")}`,
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeNames: Object.fromEntries(entries.map(([k], i) => [`#f${i}`, k])),
        ExpressionAttributeValues: Object.fromEntries(entries.map(([, v], i) => [`:v${i}`, v])),
        ReturnValues: "ALL_NEW",
      })
    );
    return out.Attributes;
  }

  app.put("/api/clubs/:clubID", writeLimit, route(async (req) => {
    const ctx = await requireAdminRole(req);
    const { fields, error } = parseClubFields(req.body, { partial: true });
    if (error) throw new HttpError(400, error);
    // Opening a private group exposes what people wrote in private.
    if (fields.Visibility && fields.Visibility !== ctx.club.Visibility && ctx.role !== "OWNER") {
      throw new HttpError(403, "Only the owner can change who sees the group", "FORBIDDEN");
    }
    if (!Object.keys(fields).length) return viewOf(ctx);
    const club = await updateMeta(ctx.id, fields);
    await syncDirectory(club);
    return viewOf({ ...ctx, club });
  }));

  // Old invite links stop working.
  app.post("/api/clubs/:clubID/invite", writeLimit, route(async (req) => {
    const ctx = await requireAdminRole(req);
    return viewOf({ ...ctx, club: await updateMeta(ctx.id, { InviteCode: newInviteCode() }) });
  }));

  app.delete("/api/clubs/:clubID", route(async (req) => {
    const { id, role } = await requireMember(req);
    if (role !== "OWNER") throw new HttpError(403, "Only the owner can delete the group", "FORBIDDEN");
    // Gone from search and unreadable first, then the contents.
    await del(DIR_PK, clubPK(id));
    dropDirectory();
    await del(clubPK(id), "META");
    const items = await queryAllPages({
      TableName: table,
      KeyConditionExpression: "PK = :pk",
      ExpressionAttributeValues: { ":pk": clubPK(id) },
      ProjectionExpression: "PK, SK, UserID, ItemType",
    });
    await deleteItemsByKey([
      ...items.filter((i) => i.ItemType === "CLUBMEMBER").map((i) => ({ PK: `USER#${i.UserID}`, SK: clubPK(id) })),
      ...items.map(({ PK, SK }) => ({ PK, SK })),
    ]);
    return {};
  }));

  // -------------------- Joining, leaving, members --------------------
  async function changeMemberCount(id, by) {
    pictureIDs.delete(id);
    try {
      const out = await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: { PK: clubPK(id), SK: "META" },
          UpdateExpression: "ADD MemberCount :n",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeValues: { ":n": by },
          ReturnValues: "ALL_NEW",
        })
      );
      if (out.Attributes.Visibility === "public") await syncDirectory(out.Attributes);
      return out.Attributes;
    } catch (e) {
      if (isConditionFailed(e)) throw notFound();
      throw e;
    }
  }

  app.post("/api/clubs/:clubID/join", writeLimit, route(async (req) => {
    const ctx = await loadClub(req);
    const { id, club, viewerID } = ctx;
    if (ctx.role) return viewOf(ctx);
    const invited = sameSecret(req.body?.invite, club.InviteCode);
    if (club.Visibility !== "public" && !invited) throw notFound();
    if (await get(clubPK(id), `BAN#${viewerID}`)) {
      throw new HttpError(403, "You can't join this group", "BANNED");
    }
    if ((club.MemberCount || 0) >= MAX_CLUB_MEMBERS) {
      throw new HttpError(409, `This group is full (${MAX_CLUB_MEMBERS} members)`, "GROUP_FULL");
    }
    await assertRoomForAnotherClub(viewerID);
    const ts = nowIso();
    let next = club;
    try {
      // Only the request that adds the row counts the member.
      await put(memberItem(id, viewerID, "MEMBER", ts), { ConditionExpression: "attribute_not_exists(PK)" });
      next = await changeMemberCount(id, 1);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
    }
    await put(userClubItem(id, viewerID, "MEMBER", ts));
    return viewOf({ ...ctx, club: next, role: "MEMBER" });
  }));

  async function removeMember(id, userID) {
    try {
      await ddb.send(
        new DeleteCommand({
          TableName: table,
          Key: { PK: clubPK(id), SK: `MEMBER#${userID}` },
          ConditionExpression: "attribute_exists(PK)",
        })
      );
      await changeMemberCount(id, -1);
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
    }
    await del(`USER#${userID}`, clubPK(id));
  }

  app.post("/api/clubs/:clubID/leave", route(async (req) => {
    const { id, role, viewerID } = await requireMember(req);
    if (role === "OWNER") {
      throw new HttpError(409, "Make someone else the owner first, or delete the group", "OWNER");
    }
    await removeMember(id, viewerID);
    return {};
  }));

  app.get("/api/clubs/:clubID/members", route(async (req) => {
    const { id, role, viewerID } = await requireRead(req);
    const offset = Math.max(0, Math.floor(Number(req.query?.offset)) || 0);
    const members = (await listPrefix(clubPK(id), "MEMBER#")).sort(byRank);
    const page = members.slice(offset, offset + MEMBERS_PAGE);
    const cards = await personCards(page.map((m) => m.UserID), viewerID);
    let shown = page.filter((m) => cards[m.UserID]);
    let hiddenCount = 0;
    if (!role && !req.auth.isAdmin) {
      // Outsiders only see members whose "Groups" setting lets them.
      const viewer = await getCachedUserProfile(viewerID);
      const allowed = await mapWithConcurrency(shown, 25, async (m) =>
        buildViewerAccess(viewerID, await getCachedUserProfile(m.UserID), viewer).canView.groups
      );
      hiddenCount = allowed.filter((ok) => !ok).length;
      shown = shown.filter((_, i) => allowed[i]);
    }
    return {
      members: shown.map((m) => ({ ...cards[m.UserID], Role: m.Role })),
      hiddenCount,
      nextOffset: offset + MEMBERS_PAGE < members.length ? offset + MEMBERS_PAGE : null,
    };
  }));

  // role: MEMBER or ADMIN, or OWNER to hand the group over.
  app.post("/api/clubs/:clubID/members/:memberID/role", writeLimit, route(async (req) => {
    const { id, role, viewerID } = await requireMember(req);
    if (role !== "OWNER") throw new HttpError(403, "Only the owner can change roles", "FORBIDDEN");
    const memberID = String(req.params.memberID || "").trim();
    const nextRole = String(req.body?.role || "");
    if (roleRank(nextRole) < 0) throw new HttpError(400, "Unknown role");
    if (memberID === viewerID) throw new HttpError(400, "Pick another member");
    const setRole = async (userID, value) => {
      for (const Key of [
        { PK: clubPK(id), SK: `MEMBER#${userID}` },
        { PK: `USER#${userID}`, SK: clubPK(id) },
      ]) {
        await ddb.send(
          new UpdateCommand({
            TableName: table,
            Key,
            UpdateExpression: "SET #r = :r",
            ConditionExpression: "attribute_exists(PK)",
            ExpressionAttributeNames: { "#r": "Role" },
            ExpressionAttributeValues: { ":r": value },
          })
        );
      }
    };
    try {
      await setRole(memberID, nextRole);
      if (nextRole === "OWNER") await setRole(viewerID, "ADMIN");
      pictureIDs.delete(id);
    } catch (e) {
      if (isConditionFailed(e)) throw new HttpError(404, "They're not in this group");
      throw e;
    }
    return {};
  }));

  // Removing someone also keeps them out until an admin lets them back in.
  app.delete("/api/clubs/:clubID/members/:memberID", writeLimit, route(async (req) => {
    const { id, role, viewerID } = await requireAdminRole(req);
    const memberID = String(req.params.memberID || "").trim();
    const member = await get(clubPK(id), `MEMBER#${memberID}`);
    if (!member) throw new HttpError(404, "They're not in this group");
    if (!outranks(role, member.Role)) throw new HttpError(403, "You can't remove them", "FORBIDDEN");
    await put({
      PK: clubPK(id), SK: `BAN#${memberID}`, ItemType: "CLUBBAN", ClubID: id, UserID: memberID, By: viewerID, CreatedAt: nowIso(),
    });
    await removeMember(id, memberID);
    return {};
  }));

  app.get("/api/clubs/:clubID/removed", route(async (req) => {
    const { id, viewerID } = await requireAdminRole(req);
    const ids = (await listPrefix(clubPK(id), "BAN#")).map((b) => b.UserID);
    const cards = await personCards(ids, viewerID);
    return { people: ids.map((x) => cards[x]).filter(Boolean) };
  }));

  app.delete("/api/clubs/:clubID/removed/:memberID", writeLimit, route(async (req) => {
    const { id } = await requireAdminRole(req);
    await del(clubPK(id), `BAN#${String(req.params.memberID || "").trim()}`);
    return {};
  }));

  // -------------------- Posts --------------------
  async function noteActivity(id) {
    try {
      const club = await updateMeta(id, { LastActivityAt: nowIso() });
      if (club.Visibility === "public") await syncDirectory(club);
    } catch (err) {
      console.warn("Group activity update failed:", err?.name || err);
    }
  }

  const toPost = ({ PK, SK, ItemType, ...post }) => ({ ...post, PostID: SK.slice("POST#".length) });

  app.get("/api/clubs/:clubID/posts", route(async (req) => {
    const { id, viewerID } = await requireRead(req);
    const before = String(req.query?.before || "").trim();
    const out = await ddb.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND SK BETWEEN :from AND :to",
        // "POST#" to "POST$" is every post; with a cursor, stop just before it.
        ExpressionAttributeValues: { ":pk": clubPK(id), ":from": "POST#", ":to": before ? `POST#${before}` : "POST$" },
        ScanIndexForward: false,
        Limit: POSTS_PAGE + 1,
      })
    );
    const all = (out.Items || []).map(toPost).filter((p) => p.PostID !== before);
    const posts = all.slice(0, POSTS_PAGE);
    return {
      posts,
      authors: await personCards(posts.map((p) => p.AuthorID), viewerID),
      nextBefore: out.LastEvaluatedKey || all.length > POSTS_PAGE ? posts[posts.length - 1]?.PostID || null : null,
    };
  }));

  app.post("/api/clubs/:clubID/posts", writeLimit, route(async (req) => {
    const { id, viewerID } = await requireMember(req);
    const note = String(req.body?.note ?? "").trim();
    const solveList = (Array.isArray(req.body?.solveList) ? req.body.solveList : []).filter(
      (s) => s && typeof s === "object"
    );
    const statShare = req.body?.statShare && typeof req.body.statShare === "object" ? req.body.statShare : null;
    if (!note && !solveList.length && !statShare) throw new HttpError(400, "Write something first");
    if (note.length > NOTE_MAX) throw new HttpError(400, `Posts can be at most ${NOTE_MAX} characters`);
    if (Buffer.byteLength(JSON.stringify({ solveList, statShare })) > POST_JSON_MAX) {
      throw new HttpError(413, "That's too big to share in a group");
    }
    const ts = nowIso();
    const item = {
      PK: clubPK(id),
      SK: `POST#${ts}#${crypto.randomBytes(4).toString("hex")}`,
      ItemType: "CLUBPOST",
      ClubID: id,
      AuthorID: viewerID,
      PostType: statShare ? "stat-share" : solveList.length ? "solve" : "text",
      Note: note,
      Event: String(req.body?.event ?? "").slice(0, 60),
      SolveList: solveList,
      StatShare: statShare,
      Comments: [],
      CreatedAt: ts,
    };
    await put(item);
    await noteActivity(id);
    return { post: toPost(item), authors: await personCards([viewerID], viewerID) };
  }));

  app.delete("/api/clubs/:clubID/posts/:postID", route(async (req) => {
    // People who left can still take their own posts down.
    const { id, role, viewerID } = await loadClub(req);
    const SK = `POST#${String(req.params.postID || "")}`;
    const post = await get(clubPK(id), SK);
    const allowed = post && (post.AuthorID === viewerID || isAdminRole(role) || req.auth.isAdmin);
    if (!allowed) throw new HttpError(404, "Post not found");
    await del(clubPK(id), SK);
    return {};
  }));

  app.post("/api/clubs/:clubID/posts/:postID/comments", writeLimit, route(async (req) => {
    const { id } = await requireMember(req);
    const built = await buildServerComment(req);
    if (built.error) throw new HttpError(400, built.error);
    const { comments } = await appendCommentToPost(
      { PK: clubPK(id), SK: `POST#${String(req.params.postID || "")}` },
      built.comment
    );
    if (!comments) throw new HttpError(404, "Post not found or comment limit reached");
    return { comments };
  }));

  // -------------------- Competitions --------------------
  const toComp = (item) => ({
    id: item.CompID,
    title: item.Title,
    event: item.Event,
    format: item.Format,
    attempts: COMP_FORMATS[item.Format]?.attempts || 0,
    startsAt: item.StartsAt,
    endsAt: item.EndsAt,
    entrants: Number(item.EntrantCount) || 0,
    createdBy: item.CreatedBy,
    ended: Date.parse(item.EndsAt) <= Date.now(),
  });

  async function loadComp(req, ctx) {
    const comp = await get(clubPK(ctx.id), `COMP#${String(req.params.compID || "")}`);
    if (!comp) throw new HttpError(404, "Competition not found", "NOT_FOUND");
    return comp;
  }

  // Scrambles come out one at a time, so nobody can practise the next one. The
  // whole set opens up once the viewer is done or the competition is over.
  function entryView(comp, attempts, isMember) {
    const { ended } = toComp(comp);
    const total = comp.Scrambles.length;
    const done = attempts.length >= total;
    return {
      attempts: attempts.map((a) => ({ ms: a.Ms, penalty: a.Penalty || null })),
      nextScramble: isMember && !ended && !done ? comp.Scrambles[attempts.length] : null,
      scrambles: ended || done ? comp.Scrambles : comp.Scrambles.slice(0, attempts.length),
      done,
    };
  }

  app.get("/api/clubs/:clubID/comps", route(async (req) => {
    const { id } = await requireRead(req);
    const out = await ddb.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :pfx)",
        ExpressionAttributeValues: { ":pk": clubPK(id), ":pfx": "COMP#" },
        ScanIndexForward: false,
        Limit: COMPS_LIMIT,
      })
    );
    return { comps: (out.Items || []).map(toComp) };
  }));

  app.post("/api/clubs/:clubID/comps", writeLimit, route(async (req) => {
    const { id, club, role, viewerID } = await requireMember(req);
    if (!canCreateComp(club, role)) {
      throw new HttpError(403, "Only the group's admins can start competitions", "FORBIDDEN");
    }
    const { fields, error } = parseCompFields(req.body);
    if (error) throw new HttpError(400, error);
    const compID = newSortableID();
    const item = {
      PK: clubPK(id), SK: `COMP#${compID}`, ItemType: "CLUBCOMP", ClubID: id, CompID: compID,
      ...fields, EntrantCount: 0, CreatedBy: viewerID, CreatedAt: nowIso(),
    };
    await put(item);
    await noteActivity(id);
    return { comp: toComp(item) };
  }));

  app.get("/api/clubs/:clubID/comps/:compID", route(async (req) => {
    const ctx = await requireRead(req);
    const comp = await loadComp(req, ctx);
    const results = await listPrefix(clubPK(ctx.id), `RESULT#${comp.CompID}#`);
    const rows = rankResults(comp.Format, results);
    const mine = results.find((r) => r.UserID === ctx.viewerID);
    return {
      comp: {
        ...toComp(comp),
        canDelete: isAdminRole(ctx.role) || (!!ctx.role && comp.CreatedBy === ctx.viewerID),
      },
      entry: entryView(comp, mine?.Attempts || [], !!ctx.role),
      isMember: !!ctx.role,
      rows,
      people: await personCards(rows.map((r) => r.userID), ctx.viewerID),
    };
  }));

  app.post("/api/clubs/:clubID/comps/:compID/attempts", writeLimit, route(async (req) => {
    const ctx = await requireMember(req);
    const comp = await loadComp(req, ctx);
    if (toComp(comp).ended) throw new HttpError(409, "This competition has ended", "ENDED");
    const index = Number(req.body?.index);
    const ms = Math.round(Number(req.body?.ms));
    if (!Number.isInteger(index) || index < 0 || index >= comp.Scrambles.length) {
      throw new HttpError(400, "Unknown attempt");
    }
    if (!Number.isFinite(ms) || ms <= 0 || ms > ATTEMPT_MAX_MS) throw new HttpError(400, "That time isn't valid");
    const ts = nowIso();
    const Key = { PK: clubPK(ctx.id), SK: `RESULT#${comp.CompID}#${ctx.viewerID}` };
    let saved;
    try {
      // Attempts go in once each and in order.
      saved = await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key,
          UpdateExpression:
            "SET Attempts = list_append(if_not_exists(Attempts, :none), :one), ItemType = :type, ClubID = :club, CompID = :comp, UserID = :user, UpdatedAt = :ts",
          ConditionExpression: index === 0 ? "attribute_not_exists(PK)" : "size(Attempts) = :index",
          ExpressionAttributeValues: {
            ":none": [],
            ":one": [{ Ms: ms, Penalty: parsePenalty(req.body?.penalty), At: ts }],
            ":type": "CLUBRESULT",
            ":club": ctx.id,
            ":comp": comp.CompID,
            ":user": ctx.viewerID,
            ":ts": ts,
            ...(index === 0 ? {} : { ":index": index }),
          },
          ReturnValues: "ALL_NEW",
        })
      );
    } catch (e) {
      if (!isConditionFailed(e)) throw e;
      // The same time sent again means the first reply got lost on the way back.
      const attempts = (await get(Key.PK, Key.SK, true))?.Attempts || [];
      if (attempts.length === index + 1 && attempts[index].Ms === ms) return { entry: entryView(comp, attempts, true) };
      throw new HttpError(409, "That attempt is already in", "ATTEMPT_TAKEN");
    }
    if (index === 0) {
      await ddb
        .send(
          new UpdateCommand({
            TableName: table,
            Key: { PK: comp.PK, SK: comp.SK },
            UpdateExpression: "ADD EntrantCount :one",
            ConditionExpression: "attribute_exists(PK)",
            ExpressionAttributeValues: { ":one": 1 },
          })
        )
        .catch((err) => console.warn("Entrant count update failed:", err?.name || err));
    }
    return { entry: entryView(comp, saved.Attributes.Attempts, true) };
  }));

  // Only the latest attempt's penalty can change, and only while it runs.
  app.put("/api/clubs/:clubID/comps/:compID/attempts/:index", writeLimit, route(async (req) => {
    const ctx = await requireMember(req);
    const comp = await loadComp(req, ctx);
    if (toComp(comp).ended) throw new HttpError(409, "This competition has ended", "ENDED");
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= comp.Scrambles.length) {
      throw new HttpError(400, "Unknown attempt");
    }
    try {
      const saved = await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: { PK: clubPK(ctx.id), SK: `RESULT#${comp.CompID}#${ctx.viewerID}` },
          UpdateExpression: `SET Attempts[${index}].Penalty = :p, UpdatedAt = :ts`,
          ConditionExpression: "size(Attempts) = :count",
          ExpressionAttributeValues: { ":p": parsePenalty(req.body?.penalty), ":ts": nowIso(), ":count": index + 1 },
          ReturnValues: "ALL_NEW",
        })
      );
      return { entry: entryView(comp, saved.Attributes.Attempts, true) };
    } catch (e) {
      if (isConditionFailed(e)) throw new HttpError(409, "Only your latest attempt can be changed", "LOCKED");
      throw e;
    }
  }));

  app.delete("/api/clubs/:clubID/comps/:compID", route(async (req) => {
    const ctx = await requireMember(req);
    const comp = await loadComp(req, ctx);
    if (!isAdminRole(ctx.role) && comp.CreatedBy !== ctx.viewerID) {
      throw new HttpError(403, "Only the group's admins can delete this", "FORBIDDEN");
    }
    const results = await listPrefix(clubPK(ctx.id), `RESULT#${comp.CompID}#`);
    await deleteItemsByKey([comp, ...results].map(({ PK, SK }) => ({ PK, SK })));
    return {};
  }));
}

module.exports = { registerClubRoutes };
