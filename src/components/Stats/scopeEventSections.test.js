import { buildScopeEventSections } from "./scopeEventSections";

const names = (sections, key) =>
  (sections.find((s) => s.key === key)?.rows || []).flatMap((row) => row.events.map((event) => event.name));

test("groups events like the event selector, with readable relay names", () => {
  const sections = buildScopeEventSections(
    ["A_LOT", "RELAY_2X2-4X4_222_333_444", "SKEWB", "333", "222", "MBLD", "MY_RELAY"],
    [{ EventID: "MY_RELAY", EventName: "My relay", isRelayEvent: true }]
  );
  expect(sections.map((s) => s.key)).toEqual(["main", "relays", "custom"]);
  expect(names(sections, "main")).toEqual(["2x2", "3x3", "MBLD", "Skewb"]);
  expect(names(sections, "relays")).toEqual(["2x2-4x4 Relay", "My relay"]);
  expect(names(sections, "custom")).toEqual(["A LOT"]);
});

test("leaves out empty sections", () => {
  expect(buildScopeEventSections(["333"]).map((s) => s.key)).toEqual(["main"]);
  expect(buildScopeEventSections([])).toEqual([]);
});
