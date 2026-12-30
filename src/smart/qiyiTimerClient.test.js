import { GanTimerState } from "gan-web-bluetooth";
import { QiyiTimerClient } from "./qiyiTimerClient";
import { TimerMessageReader, encodeTimerHello, encodeTimerMessage, qiyiTimerMacCandidates } from "./qiyiProtocol";

jest.mock("gan-web-bluetooth", () => ({
  GanTimerState: { DISCONNECT: 0, GET_SET: 1, HANDS_OFF: 2, RUNNING: 3, STOPPED: 4, IDLE: 5, HANDS_ON: 6, FINISHED: 7 },
}));

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const STATE = { idle: 0, inspection: 1, ready: 2, running: 3, finished: 4, stopped: 5 };
const status = (seq, state, ms = 0) => encodeTimerMessage(seq, 0, 0x1003, [4, 4, 0, 5, STATE[state], ...u32(ms)]);
const record = (seq, ack, ms) => encodeTimerMessage(seq, ack, 0x1003, [1, 1, 0, 12, 0, 0, 0, 0, ...u32(ms), ...u32(9000)]);

function read(packets) {
  const reader = new TimerMessageReader();
  return packets.map((p) => reader.push(p)).pop();
}

describe("messages", () => {
  test("names give addresses", () => {
    expect(qiyiTimerMacCandidates("QY-Timer-01AB ")).toEqual(["CC:A1:00:00:01:AB"]);
    expect(qiyiTimerMacCandidates("QY-Timer-V2-01AB")).toEqual(["CC:A1:00:00:01:AB"]);
    expect(qiyiTimerMacCandidates("QY-Adapter-B-9F03")).toEqual(["CC:A8:00:00:9F:03"]);
  });

  test("hello goes out as a 20-byte packet and then a 17-byte one", () => {
    const packets = encodeTimerHello("CC:A1:00:00:01:AB", "QY-Timer-01AB");
    expect(packets.map((p) => p.length)).toEqual([20, 17]);
    expect(Array.from(packets[0].slice(0, 4))).toEqual([0, 33, 0x40, 0]);
    expect(packets[1][0]).toBe(1);
    // The V2 timer gets other version bytes, which fall in the second packet.
    expect(packets[1]).not.toEqual(encodeTimerHello("CC:A1:00:00:01:AB", "QY-Timer-V2-01AB")[1]);
  });

  test("status and record", () => {
    expect(read(status(7, "running", 120))).toMatchObject({ type: "status", seq: 7, state: "running", ms: 120 });
    expect(read(record(8, 3, 12345))).toMatchObject({ type: "record", seq: 8, ack: 3, ms: 12345 });
  });

  test("a damaged message is dropped, and so is one joined half way", () => {
    const packets = record(8, 3, 12345);
    packets[1][5] ^= 1;
    expect(read(packets)).toBeNull();
    expect(new TimerMessageReader().push(record(8, 3, 1)[1])).toBeNull();
  });
});

describe("solves", () => {
  let client, events, written, feed;
  beforeEach(() => {
    jest.useFakeTimers();
    client = new QiyiTimerClient();
    events = [];
    written = [];
    client.writeChar = { writeValue: async (b) => written.push(b) };
    client.handlers = { onState: (e) => events.push(e) };
    feed = (packets) =>
      packets.forEach((p) => client._onNotification({ target: { value: new DataView(Uint8Array.from(p).buffer) } }));
  });
  afterEach(() => jest.useRealTimers());
  const stops = () => events.filter((e) => e.state === GanTimerState.STOPPED).map((e) => e.recordedTime.asTimestamp);

  test("finished, stopped and the record are one solve", () => {
    feed(status(1, "ready"));
    feed(status(2, "running"));
    feed(status(3, "finished", 9870));
    feed(status(4, "stopped", 9876));
    feed(record(5, 1, 9876));
    feed(status(6, "idle"));
    jest.runAllTimers();
    expect(events.map((e) => e.state)).toEqual([
      GanTimerState.GET_SET, GanTimerState.RUNNING, GanTimerState.FINISHED, GanTimerState.STOPPED, GanTimerState.IDLE,
    ]);
    expect(stops()).toEqual([9876]);
  });

  test("the record is acknowledged", async () => {
    feed(record(5, 1, 9876));
    await client.writes;
    expect(written).toEqual(encodeTimerMessage(2, 5, 0x1003, [0]));
  });

  test("an old record is not a solve", () => {
    feed(record(5, 1, 9876));
    feed(status(6, "stopped", 9876));
    expect(stops()).toEqual([]);
  });

  test("a reset while running drops the solve", () => {
    feed(status(2, "running"));
    feed(status(3, "idle"));
    feed(status(4, "stopped", 4000));
    expect(stops()).toEqual([]);
  });

  test("finished alone still counts, even when reset straight after", () => {
    feed(status(2, "running"));
    feed(status(3, "finished", 5000));
    feed(status(4, "idle"));
    jest.runAllTimers();
    expect(stops()).toEqual([5000]);
  });
});
