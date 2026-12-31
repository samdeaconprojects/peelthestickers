import {
  MAIN,
  defaultChoice,
  estimateImportSeconds,
  formatImportDuration,
  matchSession,
  ownDestination,
  sessionsForImport,
  withEvent,
} from "./importPlan";

const source = (more) => ({ key: "session1", name: "OH", event: "333OH", guessedEvent: null, practice: false, sessionID: null, opts: null, ...more });
const sessionsList = [
  { Event: "333", SessionID: "main", SessionName: "Main" },
  { Event: "333", SessionID: "s1", SessionName: "Slow turning" },
  { Event: "222", SessionID: "s2", SessionName: "Slow turning" },
];

test("lists a puzzle's own sessions, with Main even when it has none yet", () => {
  expect(sessionsForImport(sessionsList, "333")).toEqual([{ sessionID: "main", name: "Main" }, { sessionID: "s1", name: "Slow turning" }]);
  expect(sessionsForImport(sessionsList, "444")).toEqual([{ sessionID: "main", name: "Main" }]);
});

test("sends full solves to Main, and practice scrambles to a session of their own", () => {
  expect(defaultChoice(source(), "333")).toMatchObject({ event: "333OH", destination: MAIN, skip: false });
  expect(defaultChoice(source({ event: "333", practice: true, name: "PLL" }), "333").destination).toEqual({ name: "PLL" });
});

test("uses the scrambles, then the puzzle being viewed, when the file doesn't name one", () => {
  expect(defaultChoice(source({ event: null, guessedEvent: "CLOCK" }), "333").event).toBe("CLOCK");
  expect(defaultChoice(source({ event: null }), "444").event).toBe("444");
});

test("puts a PTS export back in the session it came from", () => {
  const relay = source({ event: "RELAY_X", sessionID: "r1", name: "Relays", opts: { sessionType: "RELAY" } });
  const choice = defaultChoice(relay, "333");
  expect(choice.destination).toEqual({ sessionID: "r1", name: "Relays", opts: { sessionType: "RELAY" } });
  expect(withEvent(choice, relay, "333").destination).toEqual({ name: "Relays" });
});

test("changing the puzzle drops a session picked by ID and keeps Main or a name", () => {
  expect(withEvent({ destination: { sessionID: "s1" } }, source(), "222")).toEqual({ destination: MAIN, event: "222" });
  expect(withEvent({ destination: { name: "New" } }, source(), "222")).toEqual({ destination: { name: "New" }, event: "222" });
});

test("a name that's already a session means that session", () => {
  const sessions = sessionsForImport(sessionsList, "333");
  expect(matchSession({ name: " slow TURNING " }, sessions)?.sessionID).toBe("s1");
  expect(matchSession(ownDestination(source(), "333"), sessions)).toBeNull();
});

test("estimates how long the server takes", () => {
  expect(formatImportDuration(estimateImportSeconds([{ count: 500, tags: {} }]))).toBe("under a minute");
  expect(formatImportDuration(estimateImportSeconds([{ count: 100000, tags: { CubeModel: "GAN" } }]))).toBe("about 14 minutes");
  expect(formatImportDuration(estimateImportSeconds([{ count: 1000000, tags: { TimerInput: "Keyboard" } }]))).toBe("about 2.5 hours");
});
