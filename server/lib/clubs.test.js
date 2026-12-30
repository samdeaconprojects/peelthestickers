const test = require("node:test");
const assert = require("node:assert");
const {
  parseClubFields, canReadClub, canCreateComp, outranks, parseCompFields, computeCompResult, rankResults,
} = require("./clubs");
const { createPeopleDirectory, matchRank, toDirectoryRow } = require("./peopleSearch");

const at = (Ms, Penalty = null) => ({ Ms, Penalty });

test("groups are private unless they clearly ask to be public", () => {
  assert.strictEqual(parseClubFields({ name: "Cubers" }).fields.Visibility, "private");
  assert.strictEqual(parseClubFields({ name: "Cubers", visibility: "PUBLIC" }).fields.Visibility, "private");
  assert.strictEqual(parseClubFields({ name: "Cubers", visibility: "public" }).fields.Visibility, "public");
  assert.ok(parseClubFields({ name: " a " }).error);
  assert.deepStrictEqual(Object.keys(parseClubFields({ about: "x" }, { partial: true }).fields), ["About"]);
});

test("who can read, compete and manage", () => {
  assert.strictEqual(canReadClub({ Visibility: "private" }, null), false);
  assert.strictEqual(canReadClub({ Visibility: "private" }, "MEMBER"), true);
  assert.strictEqual(canReadClub({ Visibility: "public" }, null), true);
  assert.strictEqual(canCreateComp({ CompCreators: "admins" }, "MEMBER"), false);
  assert.strictEqual(canCreateComp({ CompCreators: "members" }, "MEMBER"), true);
  assert.strictEqual(canCreateComp({ CompCreators: "members" }, null), false);
  assert.strictEqual(outranks("ADMIN", "MEMBER"), true);
  assert.strictEqual(outranks("ADMIN", "ADMIN"), false);
  assert.strictEqual(outranks("ADMIN", "OWNER"), false);
  assert.strictEqual(outranks("MEMBER", "MEMBER"), false);
});

test("competition fields are checked", () => {
  const ok = { title: "Weekly", event: "333", format: "mo3", scrambles: ["R", "U", "F"], durationMs: 86400000 };
  assert.strictEqual(parseCompFields(ok).fields.Event, "333");
  for (const bad of [{ title: "" }, { event: "RELAY" }, { format: "toString" }, { scrambles: ["R"] }, { durationMs: 1 }]) {
    assert.ok(parseCompFields({ ...ok, ...bad }).error, JSON.stringify(bad));
  }
});

test("results: averages trim best and worst, means and bests don't", () => {
  const five = [at(10000), at(11000), at(12000), at(13000), at(20000)];
  assert.strictEqual(computeCompResult("ao5", five).result, 12000);
  assert.strictEqual(computeCompResult("ao5", [...five.slice(0, 4), at(1, "DNF")]).result, 12000);
  assert.strictEqual(computeCompResult("ao5", [...five.slice(0, 3), at(1, "DNF"), at(1, "DNF")]).result, "DNF");
  assert.strictEqual(computeCompResult("mo3", [at(9000), at(10000, "+2"), at(9000)]).result, 10000);
  assert.strictEqual(computeCompResult("bo3", [at(9000, "DNF"), at(10000), at(9500)]).result, 9500);
  assert.deepStrictEqual(computeCompResult("ao5", five.slice(0, 2)), { done: false, result: null, best: 10000 });
});

test("ranking: finished, then DNF, then still solving; ties share a place", () => {
  const rows = rankResults("single", [
    { UserID: "solving", Attempts: [] },
    { UserID: "dnf", Attempts: [at(1, "DNF")] },
    { UserID: "b", Attempts: [at(9000)] },
    { UserID: "a", Attempts: [at(9000)] },
    { UserID: "c", Attempts: [at(9500)] },
  ]);
  assert.deepStrictEqual(rows.map((r) => [r.userID, r.place]), [
    ["a", 1], ["b", 1], ["c", 3], ["dnf", null], ["solving", null],
  ]);
});

test("people directory: ranks matches, folds accents, picks up changes", async () => {
  const profiles = {
    sam: { PK: "USER#sam", Name: "Sam D" },
    samuel: { PK: "USER#samuel", Name: "Zoë Quick", WCAID: "2020QUIC01" },
    flotsam: { PK: "USER#flotsam", Name: "Flo" },
  };
  const dir = createPeopleDirectory({
    listUserIDs: async () => Object.keys(profiles),
    loadProfiles: async (ids) => ids.map((id) => profiles[id]).filter(Boolean),
  });
  assert.deepStrictEqual((await dir.search("@SAM")).map((r) => r.id), ["sam", "samuel", "flotsam"]);
  assert.deepStrictEqual((await dir.search("zoe")).map((r) => r.id), ["samuel"]);
  assert.deepStrictEqual(await dir.search("2020quic01"), [{ id: "samuel", rank: 0, viaWca: true }]);
  assert.deepStrictEqual(await dir.search("s"), []);
  profiles.sam.Name = "Quentin";
  dir.markDirty("sam");
  assert.deepStrictEqual((await dir.search("quentin")).map((r) => r.id), ["sam"]);
  assert.strictEqual(matchRank(toDirectoryRow(profiles.flotsam), "nope"), -1);
});
