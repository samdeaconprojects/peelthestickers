// src/smart/qiyiCubeClient.js
//
// QiYi smart cube client (QiYi AI, X-Man Tornado V4 AI). Same surface as
// GanCubeClient / MoyuCubeClient. Format: qiyiProtocol.js.

import { CubieCube, SOLVED_FACELET, moveTokenToIndex } from "./cubieCube";
import { findWorkingMac, macFromAdvertisements, readCachedMac } from "./bleMac";
import {
  QIYI_COMPANY_ID,
  QIYI_CUBE_CHAR,
  QIYI_CUBE_NAME_PREFIXES,
  QIYI_CUBE_SERVICE,
  cubeTicksToMs,
  decodeCubePacket,
  encodeCubeAck,
  encodeCubeHello,
  encodeCubeSetState,
  qiyiCubeMacCandidates,
} from "./qiyiProtocol";
import { fitMoveTimes } from "./recon/solveRecord";

const HELLO_TRIES = 3;
const HELLO_WAIT_MS = 700;
// A turn we worked out ourselves may still show up in a later history.
const INFERRED_MATCH_TICKS = 800; // 0.5 s

function applyMove(facelets, move) {
  const from = new CubieCube();
  if (from.fromFacelet(facelets) === -1) return facelets;
  const to = new CubieCube();
  CubieCube.CubeMult(from, CubieCube.moveCube[moveTokenToIndex(move)], to);
  return to.toFaceCube();
}

const QUARTER_TURNS = [..."URFDLB"].flatMap((face) => [face, `${face}'`]);

export class QiyiCubeClient {
  constructor() {
    this.device = null;
    this.characteristic = null;
    this.mac = null;
    this.handlers = {};
    this.writes = Promise.resolve();
    this.onAnswer = null;
    this._forgetState();
  }

  _forgetState() {
    this.facelets = null;
    this.lastTicks = 0;
    this.seenAtLast = new Set(); // turns already reported at exactly lastTicks
    this.inferred = null;
  }

  get deviceInfo() {
    if (!this.device) return null;
    return { mac: this.mac, name: this.device.name?.trim() || null, id: this.device.id || null };
  }

  async connect({ onMove, onFacelets, onGyro, onDisconnect, onError } = {}) {
    this.handlers = { onMove, onFacelets, onGyro, onDisconnect, onError };

    this.device = await navigator.bluetooth.requestDevice({
      filters: QIYI_CUBE_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
      optionalServices: [QIYI_CUBE_SERVICE],
      optionalManufacturerData: [QIYI_COMPANY_ID],
    });

    try {
      const advertised = readCachedMac(this.device)
        ? null
        : await macFromAdvertisements(this.device, QIYI_COMPANY_ID);

      const server = await this.device.gatt.connect();
      this.device.addEventListener("gattserverdisconnected", this._onDisconnected);
      const service = await server.getPrimaryService(QIYI_CUBE_SERVICE);
      this.characteristic = await service.getCharacteristic(QIYI_CUBE_CHAR);
      this.characteristic.addEventListener("characteristicvaluechanged", this._onNotification);
      await this.characteristic.startNotifications();

      this.mac = await findWorkingMac({
        device: this.device,
        advertised,
        candidates: qiyiCubeMacCandidates(this.device.name),
        what: "cube",
        tryMac: (mac) => this._sayHello(mac),
      });
      return true;
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  async disconnect() {
    const { device, characteristic } = this;
    this.device = null;
    this.characteristic = null;
    this._forgetState();
    device?.removeEventListener?.("gattserverdisconnected", this._onDisconnected);
    characteristic?.removeEventListener?.("characteristicvaluechanged", this._onNotification);
    try {
      device?.gatt?.disconnect?.();
    } catch (_) {}
  }

  /** The cube answers a hello with its state. */
  async requestFacelets() {
    if (!this.mac) return;
    try {
      await this._write(encodeCubeHello(this.mac));
    } catch (_) {}
  }

  async markSolved() {
    this.facelets = SOLVED_FACELET;
    this.inferred = null;
    try {
      await this._write(encodeCubeSetState(SOLVED_FACELET));
    } catch (_) {}
  }

  computeElapsedMs(samples) {
    const times = fitMoveTimes(samples);
    return times.length >= 2 ? times[times.length - 1] : null;
  }

  _onDisconnected = () => {
    this.disconnect();
    this.handlers.onDisconnect?.();
  };

  // One GATT write at a time: overlapping ones are rejected by the browser.
  _write(bytes) {
    const run = () => {
      if (!this.characteristic) throw new Error("The cube is not connected.");
      return this.characteristic.writeValue(bytes);
    };
    this.writes = this.writes.then(run, run);
    return this.writes;
  }

  // Resolves true once the cube answers, false if it stays quiet.
  async _sayHello(mac) {
    let answered = false;
    for (let i = 0; i < HELLO_TRIES && !answered; i++) {
      const answer = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), HELLO_WAIT_MS);
        this.onAnswer = () => {
          clearTimeout(timer);
          resolve(true);
        };
      });
      await this._write(encodeCubeHello(mac));
      answered = await answer;
    }
    this.onAnswer = null;
    return answered;
  }

  _onNotification = (event) => {
    const value = event?.target?.value;
    const packet = value ? decodeCubePacket(value) : null;
    if (!packet) return;
    try {
      this._handlePacket(packet, Date.now());
    } catch (err) {
      this.handlers.onError?.(err);
    }
  };

  _handlePacket(packet, hostTs) {
    if (packet.type === "gyro") {
      this.handlers.onGyro?.({ quaternion: packet.quaternion, hostTs });
      return;
    }

    if (packet.type === "hello" || packet.needsAck) {
      this._write(encodeCubeAck(packet.header)).catch(() => {});
    }

    if (packet.type === "move") {
      this._handleMoves(packet, hostTs);
      return;
    }

    if (packet.type === "hello") this.onAnswer?.();
    // Turns up to here are part of the state it just reported.
    this.lastTicks = Math.max(this.lastTicks, packet.ticks);
    this.seenAtLast.clear();
    this.inferred = null;
    if (packet.facelets) this._report(packet.facelets);
  }

  _handleMoves(packet, hostTs) {
    for (const turn of packet.moves) this._takeTurn(turn, hostTs);

    // needsAck marks "solved", and holds even when the state sent with it is
    // one turn short: on a fast finish the cube can skip reporting the last
    // turn. If one turn closes that gap it was that one.
    if (packet.needsAck && packet.facelets !== SOLVED_FACELET && this.facelets) {
      const last = QUARTER_TURNS.find((m) => applyMove(this.facelets, m) === SOLVED_FACELET);
      if (last) {
        this._emitMove({ move: last, ticks: packet.ticks }, hostTs);
        this.inferred = { move: last, ticks: packet.ticks };
      }
      this._report(SOLVED_FACELET);
      return;
    }
    // The cube's own state wins over ours, unless it is behind an inferred turn.
    if (packet.facelets && !this.inferred) this._report(packet.facelets);
    else if (this.facelets) this._report(this.facelets);
  }

  _takeTurn({ move, ticks }, hostTs) {
    if (ticks < this.lastTicks) return;
    if (ticks > this.lastTicks) {
      this.lastTicks = ticks;
      this.seenAtLast.clear();
    } else if (this.seenAtLast.size === 0 || this.seenAtLast.has(move)) {
      // Same tick as a state report (already in it) or a turn already taken.
      return;
    }
    this.seenAtLast.add(move);

    if (this.inferred) {
      const { move: guess, ticks: at } = this.inferred;
      this.inferred = null;
      if (move === guess && ticks - at <= INFERRED_MATCH_TICKS) return;
    }
    this._emitMove({ move, ticks }, hostTs);
  }

  _emitMove({ move, ticks }, hostTs) {
    if (this.facelets) this.facelets = applyMove(this.facelets, move);
    this.handlers.onMove?.({ move, cubeTs: cubeTicksToMs(ticks), hostTs });
  }

  _report(facelets) {
    this.facelets = facelets;
    this.handlers.onFacelets?.({ facelets });
  }
}
