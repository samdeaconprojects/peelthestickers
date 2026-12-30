// server/lib/visibility.js
//
// Who may see which parts of a profile. Pure functions so the rules can be
// tested without DynamoDB; server.js loads the two profiles and calls these.
//
// Social model:
//   - profile.Friends is the list of accounts this user FOLLOWS (the name is
//     kept for compatibility with existing data and client code).
//   - profile.Followers is the reverse list, maintained by the follow routes.
//   - A "friend" is a mutual follow.
//   - profile.PrivateAccount: follows become requests in profile.FollowRequests
//     until approved, and non-followers only see the profile card.
//   - profile.Privacy: per-section audience, see PRIVACY_SECTIONS.
//   - profile.StatsAllowedFriends: people the owner shares full stats with.

const AUDIENCES = ["public", "followers", "friends", "private"];

// Rank of each relationship; a viewer may see a section when their rank is at
// least the rank its audience needs.
const RELATIONSHIP_RANK = { public: 0, follower: 1, friend: 2, self: 3 };
const AUDIENCE_RANK = { public: 0, followers: 1, friends: 2, private: 3 };

// profileStats: the stat cards on the profile page (recent solves only).
// fullStats: the whole stats page, as the owner sees it.
// Defaults: the profile page is public, full stats only go to people the owner
// shares with (StatsAllowedFriends).
// search: who finds this account in people search. It is the one section a
// private account doesn't close on its own: people have to find you to ask to
// follow you, and all they get is the profile card.
// messages: who can start a chat with them or add them to a group chat.
// comments: who can comment on their posts (they must also see the posts).
// groups: who sees the groups they're in. Private groups never show to anyone
// outside the group, whatever this says.
const PRIVACY_SECTIONS = {
  search: "public",
  profileStats: "public",
  posts: "public",
  friendsList: "public",
  liveRoom: "followers",
  fullStats: "private",
  messages: "public",
  comments: "public",
  groups: "followers",
  wcaID: "public",
  cubes: "public",
};

// Sections PrivateAccount leaves to their own setting.
const PRIVATE_ACCOUNT_EXEMPT = new Set(["search"]);

// Privacy maps saved before this version were written by a backfill, not by
// the user, so they are ignored in favour of the defaults.
const PRIVACY_VERSION = 2;

// Sections a StatsAllowedFriends grant opens regardless of relationship.
const STATS_GRANT_SECTIONS = new Set(["profileStats", "fullStats"]);

// Profile fields only the owner ever receives.
const OWNER_ONLY_FIELDS = ["Settings", "TagConfig", "FollowRequests", "Privacy", "StatsAllowedFriends"];

// Bookkeeping about the account that is nobody else's business.
const INTERNAL_FIELDS = [
  "IsPaid",
  "isPaid",
  "ImportSolveTier",
  "importSolveTier",
  "ImportSolveLimit",
  "importSolveLimit",
  "ImportSolveCount",
  "importSolveCount",
  "FollowRev",
  "LastPostAt",
];

function cleanIDList(value) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map((id) => String(id || "").trim()).filter(Boolean)));
}

function profileUserID(profile) {
  const pk = String(profile?.PK || "");
  if (pk.startsWith("USER#")) return pk.slice(5);
  return String(profile?.UserID || "").trim();
}

function getFollowing(profile) {
  return cleanIDList(profile?.Friends);
}

function getFollowers(profile) {
  return cleanIDList(profile?.Followers);
}

function getFollowRequests(profile) {
  return cleanIDList(profile?.FollowRequests);
}

function normalizePrivacy(privacy) {
  const out = { ...PRIVACY_SECTIONS, Version: PRIVACY_VERSION };
  if (!privacy || typeof privacy !== "object" || privacy.Version !== PRIVACY_VERSION) return out;
  for (const section of Object.keys(PRIVACY_SECTIONS)) {
    const audience = String(privacy[section] || "").trim();
    if (AUDIENCES.includes(audience)) out[section] = audience;
  }
  return out;
}

// relationship of viewer to owner: "self" | "friend" | "follower" | "public".
// Following is read from the viewer's own list so the answer does not depend on
// the owner's Followers list being in sync.
function getRelationship(viewerID, ownerProfile, viewerProfile, { isAdmin = false } = {}) {
  const viewer = String(viewerID || "").trim();
  const owner = profileUserID(ownerProfile);
  if (isAdmin || (viewer && viewer === owner)) return "self";
  if (!viewer || !owner) return "public";

  const viewerFollowsOwner = getFollowing(viewerProfile).includes(owner);
  if (!viewerFollowsOwner) return "public";
  const ownerFollowsViewer = getFollowing(ownerProfile).includes(viewer);
  return ownerFollowsViewer ? "friend" : "follower";
}

function canView(section, relationship, ownerProfile, viewerID = "") {
  if (relationship === "self") return true;
  if (!Object.prototype.hasOwnProperty.call(PRIVACY_SECTIONS, section)) return false;

  if (
    STATS_GRANT_SECTIONS.has(section) &&
    viewerID &&
    cleanIDList(ownerProfile?.StatsAllowedFriends).includes(String(viewerID).trim())
  ) {
    return true;
  }

  // A private account shows nothing but the profile card to non-followers.
  if (
    ownerProfile?.PrivateAccount === true &&
    relationship === "public" &&
    !PRIVATE_ACCOUNT_EXEMPT.has(section)
  ) {
    return false;
  }

  const audience = normalizePrivacy(ownerProfile?.Privacy)[section];
  const rank = RELATIONSHIP_RANK[relationship] ?? 0;
  return rank >= AUDIENCE_RANK[audience];
}

function buildViewerAccess(viewerID, ownerProfile, viewerProfile, opts = {}) {
  const relationship = getRelationship(viewerID, ownerProfile, viewerProfile, opts);
  const access = {};
  for (const section of Object.keys(PRIVACY_SECTIONS)) {
    access[section] = canView(section, relationship, ownerProfile, viewerID);
  }
  return {
    relationship,
    followsYou: getFollowing(ownerProfile).includes(String(viewerID || "").trim()),
    followRequested: getFollowRequests(ownerProfile).includes(String(viewerID || "").trim()),
    canView: access,
  };
}

// The profile as the viewer may see it. The owner gets everything; others lose
// owner-only fields and, without friendsList access, the follow lists (counts
// stay).
function sanitizeProfileForViewer(ownerProfile, viewerID, viewerProfile, opts = {}) {
  if (!ownerProfile) return null;
  const viewer = buildViewerAccess(viewerID, ownerProfile, viewerProfile, opts);
  const following = getFollowing(ownerProfile);
  const followers = getFollowers(ownerProfile);

  const out = {
    ...ownerProfile,
    FollowingCount: following.length,
    FollowerCount: followers.length,
    PrivateAccount: ownerProfile.PrivateAccount === true,
    Viewer: viewer,
  };

  if (viewer.relationship === "self") {
    out.Privacy = normalizePrivacy(ownerProfile.Privacy);
    return out;
  }

  const viewerIDTrim = String(viewerID || "").trim();
  const grantedStats = cleanIDList(ownerProfile.StatsAllowedFriends).includes(viewerIDTrim);
  for (const field of [...OWNER_ONLY_FIELDS, ...INTERNAL_FIELDS]) delete out[field];
  if (!viewer.canView.wcaID) out.WCAID = "";
  if (!viewer.canView.cubes) out.CubeCollection = [];
  if (!viewer.canView.liveRoom) delete out.ActiveRoomID;
  // Tag values (cube models, sources, people's own notes) belong to full stats.
  if (!viewer.canView.fullStats) delete out.TagCatalog;
  // Clients check StatsAllowedFriends.includes(me); keep only that answer.
  out.StatsAllowedFriends = grantedStats ? [viewerIDTrim] : [];

  if (!viewer.canView.friendsList) {
    out.Friends = [];
    out.Followers = [];
  }
  // Stat lists are private unless the owner marked them visible.
  if (Array.isArray(ownerProfile.StatLists)) {
    out.StatLists = ownerProfile.StatLists.filter((list) => list && list.visible === true);
  }
  return out;
}

// The least anyone needs to draw a person in a list: search results, group
// members, post authors, leaderboards. Unlike toProfileCard it is built up
// from named fields, so a new profile field can't leak through it.
function toPersonCard(ownerProfile, viewerID, viewerProfile, opts = {}) {
  if (!ownerProfile) return null;
  const viewer = buildViewerAccess(viewerID, ownerProfile, viewerProfile, opts);
  const userID = profileUserID(ownerProfile);
  return {
    UserID: userID,
    Name: String(ownerProfile.Name || ownerProfile.Username || userID),
    Username: String(ownerProfile.Username || userID),
    Color: String(ownerProfile.Color || "#2EC4B6"),
    ProfileEvent: String(ownerProfile.ProfileEvent || "333"),
    ProfileScramble: String(ownerProfile.ProfileScramble || ""),
    PrivateAccount: ownerProfile.PrivateAccount === true,
    Relationship: viewer.relationship,
    FollowRequested: viewer.followRequested,
  };
}

module.exports = {
  AUDIENCES,
  PRIVACY_SECTIONS,
  PRIVACY_VERSION,
  cleanIDList,
  profileUserID,
  getFollowing,
  getFollowers,
  getFollowRequests,
  normalizePrivacy,
  getRelationship,
  canView,
  buildViewerAccess,
  sanitizeProfileForViewer,
  toPersonCard,
};
