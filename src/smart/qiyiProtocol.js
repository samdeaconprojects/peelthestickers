// src/smart/qiyiProtocol.js
//
// Wire formats of QiYi's Bluetooth devices. No I/O here: the clients
// (qiyiCubeClient.js, qiyiTimerClient.js) own the connection.
//
// CUBE (QY-QYSC-…, XMD-TornadoV4-i-…), service fff0, everything on fff6.
//   AES-128-ECB with a fixed key, zero-padded to 16-byte blocks:
//     fe <length> <content…> <crc16-modbus, little endian>
//   From the cube the content is <opcode> <time u32, 1/1.6 ms> <state…>.
//   The cube says nothing until it gets a hello holding its own MAC address.
//   Gyro models also send 16-byte "cc 10" quaternion packets.
//   Documented at https://codeberg.org/Flying-Toast/qiyi_smartcube_protocol
//
// TIMER (QY-Timer-…, QY-Adapter-…), service fd50.
//   Message: <seq u32> <ack u32> <command u16> <length u16> <data…>
//   <crc16-modbus, big endian>, AES-128-ECB with another fixed key, sent as
//   packets of [0, total + 2, 0x40, 0] + block, then [n] + block.
//   Also needs a hello with the MAC. Format known from open source drivers.

import aesjs from "aes-js";

export const QIYI_COMPANY_ID = 0x0504;

const BLOCK = 16;

export function crc16Modbus(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

export function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return Uint8Array.from(data || []);
}

function makeCipher(key) {
  const cipher = () => new aesjs.ModeOfOperation.ecb(Uint8Array.from(key));
  return {
    encrypt: (bytes) => Uint8Array.from(cipher().encrypt(Uint8Array.from(bytes))),
    decrypt: (bytes) => Uint8Array.from(cipher().decrypt(Uint8Array.from(bytes))),
  };
}

function u32(bytes, at) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

function i16(bytes, at) {
  const v = (bytes[at] << 8) | bytes[at + 1];
  return v & 0x8000 ? v - 0x10000 : v;
}

// "AA:BB:CC:DD:EE:FF" -> its bytes, last first (how both hellos carry it).
function reversedMac(mac) {
  const parts = String(mac || "").trim().split(/[:\-\s]+/).map((p) => parseInt(p, 16));
  if (parts.length !== 6 || parts.some((p) => !(p >= 0 && p <= 255))) {
    throw new Error("Not a Bluetooth address.");
  }
  return parts.reverse();
}

function macFromParts(prefix, last4) {
  return `${prefix}:${last4.slice(0, 2)}:${last4.slice(2, 4)}`.toUpperCase();
}

// ---------------------------------------------------------------- cube

export const QIYI_CUBE_SERVICE = "0000fff0-0000-1000-8000-00805f9b34fb";
export const QIYI_CUBE_CHAR = "0000fff6-0000-1000-8000-00805f9b34fb";
export const QIYI_CUBE_NAME_PREFIXES = ["QY-QYSC", "XMD-TornadoV4-i"];

const cubeCipher = makeCipher([
  0x57, 0xb1, 0xf9, 0xab, 0xcd, 0x5a, 0xe8, 0xa7, 0x9c, 0xb9, 0x8c, 0xe7, 0x57, 0x8c, 0x51, 0x08,
]);

const STATE_BYTES = 27;
const STATE_LETTERS = "LRDUFB"; // colour 0..5 = orange, red, yellow, white, green, blue
const MOVES = ["L'", "L", "R'", "R", "D'", "D", "U'", "U", "F'", "F", "B'", "B"]; // codes 1..12
const TICKS_PER_MS = 1.6;

/** Addresses a cube of this name can have (the name ends in the last 2 bytes). */
export function qiyiCubeMacCandidates(name) {
  const m = /^(QY-QYSC-A|QY-QYSC-S|XMD-TornadoV4-i)-([0-9A-F]{4})$/i.exec(String(name || "").trim());
  if (!m) return [];
  const prefixes = {
    "QY-QYSC-A": ["CC:A2:00:00"],
    "QY-QYSC-S": ["CC:A3:00:00", "CC:A3:00:01"],
    "XMD-TORNADOV4-I": ["CC:A6:00:00"],
  }[m[1].toUpperCase()];
  return prefixes.map((p) => macFromParts(p, m[2]));
}

function encodeCubeMessage(content) {
  const msg = [0xfe, content.length + 4, ...content];
  const crc = crc16Modbus(msg);
  msg.push(crc & 0xff, crc >> 8);
  while (msg.length % BLOCK) msg.push(0);
  return cubeCipher.encrypt(msg);
}

export function encodeCubeHello(mac) {
  return encodeCubeMessage([0, 0x6b, 1, 0, 0, 0x22, 6, 0, 2, 8, 0, ...reversedMac(mac)]);
}

/** Acknowledge a message (`header` = its opcode + time, as decoded). */
export function encodeCubeAck(header) {
  return encodeCubeMessage([...header]);
}

function encodeState(facelets) {
  const out = new Array(STATE_BYTES).fill(0);
  for (let i = 0; i < 54; i++) out[i >> 1] |= STATE_LETTERS.indexOf(facelets[i]) << (i % 2 ? 4 : 0);
  return out;
}

/** Tell the cube which state it is in (after the user solved it by hand). */
export function encodeCubeSetState(facelets) {
  return encodeCubeMessage([4, 0x17, 0x88, 0x8b, 0x31, ...encodeState(facelets), 0, 0]);
}

// 54 facelets in URFDLB order, or null if they aren't nine of each colour.
function decodeState(bytes) {
  const counts = [0, 0, 0, 0, 0, 0];
  let out = "";
  for (let i = 0; i < 54; i++) {
    const colour = (bytes[i >> 1] >> (i % 2 ? 4 : 0)) & 0xf;
    if (colour > 5) return null;
    counts[colour] += 1;
    out += STATE_LETTERS[colour];
  }
  return counts.every((c) => c === 9) ? out : null;
}

/**
 * One notification -> null (not a valid message) or
 *   { type: "gyro", quaternion }
 *   { type: "hello" | "state" | "synced", header, ticks, facelets, battery }
 *   { type: "move", …, needsAck, moves: [{ move, ticks }] oldest first }
 * A move message repeats the last ten or so turns, so callers drop the ones
 * they have already seen.
 */
export function decodeCubePacket(data) {
  const raw = toBytes(data);
  if (!raw.length || raw.length % BLOCK) return null;
  const msg = cubeCipher.decrypt(raw);

  if (msg[0] === 0xcc && msg[1] === 0x10) {
    if (crc16Modbus(msg.subarray(0, 14)) !== (msg[14] | (msg[15] << 8))) return null;
    const v = [6, 8, 10, 12].map((at) => i16(msg, at) / 1000);
    // To the axes the GAN library reports, which the app is built around.
    return { type: "gyro", quaternion: { x: v[0], y: -v[2], z: v[1], w: v[3] } };
  }

  const length = msg[1];
  if (msg[0] !== 0xfe || length < 9 || length > msg.length) return null;
  if (crc16Modbus(msg.subarray(0, length - 2)) !== (msg[length - 2] | (msg[length - 1] << 8))) return null;

  const type = { 2: "hello", 3: "move", 4: "synced", 5: "state" }[msg[2]];
  if (!type || length < 38) return null;
  const out = {
    type,
    header: Array.from(msg.subarray(2, 7)),
    ticks: u32(msg, 3),
    facelets: decodeState(msg.subarray(7, 7 + STATE_BYTES)),
    battery: msg[35],
  };
  if (type !== "move") return out;

  const turns = [];
  const add = (code, ticks) => {
    if (code >= 1 && code <= 12) turns.push({ move: MOVES[code - 1], ticks });
  };
  // History (unused slots are all ff), then this message's own turn.
  for (let at = 36; at + 5 <= Math.min(91, length - 2); at += 5) add(msg[at + 4], u32(msg, at));
  add(msg[34], out.ticks);
  turns.sort((a, b) => a.ticks - b.ticks);
  return { ...out, moves: turns, needsAck: length > 93 && msg[91] === 1 };
}

export function cubeTicksToMs(ticks) {
  return Math.trunc(ticks / TICKS_PER_MS);
}

// --------------------------------------------------------------- timer

export const QIYI_TIMER_SERVICE = "0000fd50-0000-1000-8000-00805f9b34fb";
export const QIYI_TIMER_WRITE_CHAR = "00000001-0000-1001-8001-00805f9b07d0";
export const QIYI_TIMER_NOTIFY_CHAR = "00000002-0000-1001-8001-00805f9b07d0";
export const QIYI_TIMER_NAME_PREFIXES = ["QY-Timer", "QY-Adapter"];

const timerCipher = makeCipher(new Array(BLOCK).fill(0x77));
const TIMER_HEADER = 12;
const CMD_HELLO = 0x0001;
const CMD_REPORT = 0x1003;

const TIMER_STATES = ["idle", "inspection", "ready", "running", "finished", "stopped", "off"];

export function qiyiTimerMacCandidates(name) {
  const m = /^QY-(Timer|Adapter).*-([0-9A-F]{4})$/i.exec(String(name || "").trim());
  if (!m) return [];
  return [macFromParts(m[1].toLowerCase() === "adapter" ? "CC:A8:00:00" : "CC:A1:00:00", m[2])];
}

/** Message -> the packets to write, in order. */
export function encodeTimerMessage(seq, ack, command, data) {
  const msg = [
    ...[seq, ack].flatMap((n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]),
    command >> 8, command & 0xff,
    data.length >> 8, data.length & 0xff,
    ...data,
  ];
  const crc = crc16Modbus(msg);
  msg.push(crc >> 8, crc & 0xff);
  const total = msg.length;
  while (msg.length % BLOCK) msg.push(1);
  const body = timerCipher.encrypt(msg);

  const packets = [];
  for (let at = 0; at < body.length; at += BLOCK) {
    const head = at === 0 ? [0, total + 2, 0x40, 0] : [at / BLOCK];
    packets.push(Uint8Array.from([...head, ...body.subarray(at, at + BLOCK)]));
  }
  return packets;
}

/** The V2 timer only answers its own version bytes. */
export function encodeTimerHello(mac, name) {
  const version = /^QY-Timer-V2-/i.test(String(name || "").trim())
    ? [36, 5, 0, 4, 77, 20]
    : [33, 8, 0, 1, 5, 90];
  return encodeTimerMessage(1, 0, CMD_HELLO, [0, 0, 0, 0, 0, ...version, ...reversedMac(mac)]);
}

export function encodeTimerAck(message) {
  return encodeTimerMessage((message.ack + 1) >>> 0, message.seq, CMD_REPORT, [0]);
}

function decodeTimerMessage(msg) {
  if (msg.length < TIMER_HEADER + 2) return null;
  const length = (msg[10] << 8) | msg[11];
  const end = TIMER_HEADER + length;
  if (end + 2 > msg.length) return null;
  if (crc16Modbus(msg.subarray(0, end)) !== ((msg[end] << 8) | msg[end + 1])) return null;

  const base = { type: "other", seq: u32(msg, 0), ack: u32(msg, 4) };
  if (((msg[8] << 8) | msg[9]) !== CMD_REPORT) return base;
  const data = msg.subarray(TIMER_HEADER, end);
  if (data[0] === 1 && data[1] === 1 && data.length >= 12) {
    return { ...base, type: "record", ms: u32(data, 8) };
  }
  if (data[0] === 4 && data[1] === 4 && data.length >= 5) {
    return {
      ...base,
      type: "status",
      state: TIMER_STATES[data[4]] || "unknown",
      ms: data.length >= 9 ? u32(data, 5) : null,
    };
  }
  return base;
}

/** Joins notifications back into messages: push() returns one when complete. */
export class TimerMessageReader {
  constructor() {
    this.reset();
  }

  reset() {
    this.next = 0;
    this.total = 0;
    this.body = [];
  }

  push(data) {
    const packet = toBytes(data);
    if (packet[0] !== this.next) this.reset();
    if (packet[0] !== this.next) return null; // the middle of a message we missed
    const first = packet[0] === 0;
    const payload = packet.subarray(first ? 4 : 1);
    if (!payload.length || payload.length % BLOCK) {
      this.reset();
      return null;
    }
    if (first) this.total = packet[1] - 2;
    this.body.push(...timerCipher.decrypt(payload));
    if (this.body.length < this.total) {
      this.next += 1;
      return null;
    }
    const msg = Uint8Array.from(this.body.slice(0, this.total));
    this.reset();
    return decodeTimerMessage(msg);
  }
}
