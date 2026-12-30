// Search and groups. The API calls these "clubs" because /api/group is group
// chats; the app calls them Groups. See server/lib/clubs.js.
import { apiDelete, apiGet, apiPost, apiPut } from "./api.js";

const enc = (value) => encodeURIComponent(String(value ?? "").trim());
const club = (id, rest = "") => `/api/clubs/${enc(id)}${rest}`;
const comp = (id, compID, rest = "") => club(id, `/comps/${enc(compID)}${rest}`);

export const searchAll = (query = "") => apiGet(`/api/search?q=${enc(query)}`);

export const getMyClubs = async () => (await apiGet("/api/clubs"))?.clubs || [];
export const getClubsOf = (userID) => apiGet(`/api/clubs/of/${enc(userID)}`);
export const createClub = (fields) => apiPost("/api/clubs", fields);
export const getClub = (id, invite = "") => apiGet(club(id, invite ? `?invite=${enc(invite)}` : ""));
export const updateClub = (id, fields) => apiPut(club(id), fields);
export const deleteClub = (id) => apiDelete(club(id));
export const resetClubInvite = (id) => apiPost(club(id, "/invite"), {});
export const joinClub = (id, invite = "") => apiPost(club(id, "/join"), { invite });
export const leaveClub = (id) => apiPost(club(id, "/leave"), {});

export const getClubMembers = (id, offset = 0) => apiGet(club(id, `/members?offset=${offset}`));
export const setClubRole = (id, userID, role) => apiPost(club(id, `/members/${enc(userID)}/role`), { role });
export const removeClubMember = (id, userID) => apiDelete(club(id, `/members/${enc(userID)}`));
export const getRemovedMembers = async (id) => (await apiGet(club(id, "/removed")))?.people || [];
export const allowMemberBack = (id, userID) => apiDelete(club(id, `/removed/${enc(userID)}`));

export const getClubPosts = (id, before = "") => apiGet(club(id, `/posts${before ? `?before=${enc(before)}` : ""}`));
export const createClubPost = (id, post) => apiPost(club(id, "/posts"), post);
export const deleteClubPost = (id, postID) => apiDelete(club(id, `/posts/${enc(postID)}`));
export const commentOnClubPost = (id, postID, text) => apiPost(club(id, `/posts/${enc(postID)}/comments`), { text });

export const getClubComps = async (id) => (await apiGet(club(id, "/comps")))?.comps || [];
export const createClubComp = (id, fields) => apiPost(club(id, "/comps"), fields);
export const getClubComp = (id, compID) => apiGet(comp(id, compID));
export const deleteClubComp = (id, compID) => apiDelete(comp(id, compID));
export const submitCompAttempt = (id, compID, attempt) => apiPost(comp(id, compID, "/attempts"), attempt);
export const setCompPenalty = (id, compID, index, penalty) =>
  apiPut(comp(id, compID, `/attempts/${index}`), { penalty });
