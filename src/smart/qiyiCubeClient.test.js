import captures from "./__fixtures__/qiyiCaptures.json";
import { QiyiCubeClient } from "./qiyiCubeClient";
import {
  crc16Modbus,
  decodeCubePacket,
  encodeCubeAck,
  encodeCubeHello,
  encodeCubeSetState,
  qiyiCubeMacCandidates,
} from "./qiyiProtocol";
import { SOLVED, applyAlg } from "./recon/cube3";

const hex = (s) => Uint8Array.from(s.match(/../g).map((b) => parseInt(b, 16)));
const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
const view = (bytes) => new DataView(Uint8Array.from(bytes).buffer);

describe("messages match recorded cubes", () => {
  test.each(["qiyiAi", "tornadoV4"])("%s hello and ack", (key) => {
    const c = captures[key];
    expect(toHex(encodeCubeHello(c.mac))).toBe(c.hello);
    const hello = c.notifications.map((n) => decodeCubePacket(hex(n))).find((p) => p?.type === "hello");
    expect(toHex(encodeCubeAck(hello.header))).toBe(c.firstAck);
  });

  test("the name gives the address, padding and all", () => {
    expect(qiyiCubeMacCandidates(captures.qiyiAi.name)).toContain(captures.qiyiAi.mac.toUpperCase());
    expect(qiyiCubeMacCandidates(captures.tornadoV4.name)).toContain(captures.tornadoV4.mac.toUpperCase());
    expect(qiyiCubeMacCandidates("GAN12_1234")).toEqual([]);
  });

  test("gyro", () => {
    const g = captures.tornadoV4.notifications.map((n) => decodeCubePacket(hex(n))).find((p) => p?.type === "gyro");
    expect(g.quaternion).toEqual(captures.tornadoV4.firstQuaternion);
  });

  test("damaged and foreign packets are dropped", () => {
    const bad = hex(captures.qiyiAi.notifications[0]);
    bad[3] ^= 1;
    expect(decodeCubePacket(bad)).toBeNull();
    expect(decodeCubePacket([1, 2, 3])).toBeNull();
  });

  test("crc", () => {
    // Example from the protocol document.
    expect(crc16Modbus([0xfe, 0x09, 0x02, 0x00, 0x02, 0x45, 0x2c])).toBe(0x1bef);
  });
});

function clientWithHandlers() {
  const client = new QiyiCubeClient();
  const written = [];
  client.characteristic = { writeValue: async (b) => written.push(toHex(b)) };
  const log = { moves: [], facelets: [], written };
  client.handlers = {
    onMove: (m) => log.moves.push(m),
    onFacelets: ({ facelets }) => log.facelets.push(facelets),
  };
  const feed = (bytes) => client._onNotification({ target: { value: view(bytes) } });
  return { client, log, feed };
}

test("replaying a recorded session gives its moves and state", async () => {
  const { log, feed } = clientWithHandlers();
  captures.qiyiAi.notifications.forEach((n) => feed(hex(n)));
  await new Promise((r) => setTimeout(r));
  expect(log.moves.map((m) => m.move)).toEqual(captures.qiyiAi.moves);
  expect(log.facelets[log.facelets.length - 1]).toBe(captures.qiyiAi.finalFacelets);
  const times = log.moves.map((m) => m.cubeTs);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(log.written[0]).toBe(captures.qiyiAi.firstAck);
});

test("turns in lost notifications come back from the next one's history", () => {
  const { log, feed } = clientWithHandlers();
  captures.qiyiAi.notifications.forEach((n, i) => {
    if (i % 4 !== 2) feed(hex(n));
  });
  expect(log.moves.map((m) => m.move)).toEqual(captures.qiyiAi.moves);
});

describe("a finish the cube reports one turn short", () => {
  const packet = (over) => ({
    type: "move", header: [3, 0, 0, 0, 0], battery: 90, needsAck: false, ticks: 1000, ...over,
  });
  const short = applyAlg(SOLVED, "U'");

  test("the missing turn is filled in once", () => {
    const { client, log } = clientWithHandlers();
    client._handlePacket({ type: "hello", header: [2, 0, 0, 0, 0], ticks: 500, facelets: applyAlg(SOLVED, "U' R'") }, 1);
    client._handlePacket(packet({ facelets: short, needsAck: true, moves: [{ move: "R", ticks: 1000 }] }), 2);
    expect(log.moves.map((m) => m.move)).toEqual(["R", "U"]);
    expect(log.facelets[log.facelets.length - 1]).toBe(SOLVED);

    // It turns up in the next history: not a second U.
    client._handlePacket(
      packet({
        ticks: 5000,
        facelets: applyAlg(SOLVED, "F"),
        moves: [{ move: "R", ticks: 1000 }, { move: "U", ticks: 1010 }, { move: "F", ticks: 5000 }],
      }),
      3
    );
    expect(log.moves.map((m) => m.move)).toEqual(["R", "U", "F"]);
  });
});

test("set-state message carries the state the cube sends back", () => {
  // Same layout as the reply, so decoding it as one round-trips the state.
  expect(encodeCubeSetState(SOLVED)).toHaveLength(48);
  expect(decodeCubePacket(encodeCubeSetState(SOLVED)).facelets).toBe(SOLVED);
});

describe("connecting", () => {
  const original = navigator.bluetooth;
  afterEach(() => {
    Object.defineProperty(navigator, "bluetooth", { value: original, configurable: true });
    window.localStorage.clear();
  });

  // A cube that, like the real one, only answers a hello with its own address.
  function fakeCube(mac, name) {
    const chr = new EventTarget();
    chr.startNotifications = async () => {};
    chr.writeValue = async (bytes) => {
      if (toHex(bytes) !== toHex(encodeCubeHello(mac))) return;
      const event = new Event("characteristicvaluechanged");
      chr.value = view(hex(captures.qiyiAi.notifications[0]));
      setTimeout(() => chr.dispatchEvent(event));
    };
    const device = new EventTarget();
    Object.assign(device, {
      name, id: "abc",
      gatt: {
        connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => chr }) }),
        disconnect: () => {},
      },
    });
    Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async () => device }, configurable: true });
  }

  test("tries each address the name allows and remembers the right one", async () => {
    fakeCube("CC:A3:00:01:A0:E6", "QY-QYSC-S-A0E6   ");
    const client = new QiyiCubeClient();
    const onFacelets = jest.fn();
    await client.connect({ onFacelets });
    expect(client.deviceInfo).toEqual({ mac: "CC:A3:00:01:A0:E6", name: "QY-QYSC-S-A0E6", id: "abc" });
    expect(onFacelets).toHaveBeenCalledWith({ facelets: SOLVED });
    expect(window.localStorage.getItem("pts.ble.mac.abc")).toBe("CC:A3:00:01:A0:E6");
  }, 10000);
});
