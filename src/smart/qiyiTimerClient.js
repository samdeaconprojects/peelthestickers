// src/smart/qiyiTimerClient.js
//
// QiYi Smart Timer, and the QiYi Bluetooth adapter that plugs into a wired
// timer. Same surface and events as GanTimerClient, so GanTimerContext drives
// either. Format: qiyiProtocol.js.

import { GanTimerState } from "gan-web-bluetooth";
import { findWorkingMac, macFromAdvertisements, readCachedMac } from "./bleMac";
import {
  QIYI_COMPANY_ID,
  QIYI_TIMER_NAME_PREFIXES,
  QIYI_TIMER_NOTIFY_CHAR,
  QIYI_TIMER_SERVICE,
  QIYI_TIMER_WRITE_CHAR,
  TimerMessageReader,
  encodeTimerAck,
  encodeTimerHello,
  qiyiTimerMacCandidates,
} from "./qiyiProtocol";

const HELLO_WAIT_MS = 3000;
// "finished" comes first; "stopped" and the stored record follow with the
// final time. Only fall back to the first one if neither arrives.
const FINAL_TIME_WAIT_MS = 700;
const NO_TIME = 0xffffffff;

export class QiyiTimerClient {
  constructor() {
    this.device = null;
    this.writeChar = null;
    this.notifyChar = null;
    this.handlers = {};
    this.reader = new TimerMessageReader();
    this.writes = Promise.resolve();
    this.onAnswer = null;
    this.running = false;
    this.finishTimer = null;
  }

  async connect({ onState, onDisconnect, onError } = {}) {
    this.handlers = { onState, onDisconnect, onError };
    this.device = await navigator.bluetooth.requestDevice({
      filters: QIYI_TIMER_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
      optionalServices: [QIYI_TIMER_SERVICE],
      optionalManufacturerData: [QIYI_COMPANY_ID],
    });

    try {
      const advertised = readCachedMac(this.device)
        ? null
        : await macFromAdvertisements(this.device, QIYI_COMPANY_ID);

      const server = await this.device.gatt.connect();
      this.device.addEventListener("gattserverdisconnected", this._onDisconnected);
      const service = await server.getPrimaryService(QIYI_TIMER_SERVICE);
      this.writeChar = await service.getCharacteristic(QIYI_TIMER_WRITE_CHAR);
      this.notifyChar = await service.getCharacteristic(QIYI_TIMER_NOTIFY_CHAR);
      this.notifyChar.addEventListener("characteristicvaluechanged", this._onNotification);
      await this.notifyChar.startNotifications();

      await findWorkingMac({
        device: this.device,
        advertised,
        candidates: qiyiTimerMacCandidates(this.device.name),
        what: "timer",
        tryMac: (mac) => this._sayHello(mac),
      });
      return true;
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  async disconnect() {
    const { device, notifyChar } = this;
    this.device = null;
    this.writeChar = null;
    this.notifyChar = null;
    this.running = false;
    clearTimeout(this.finishTimer);
    this.reader.reset();
    device?.removeEventListener?.("gattserverdisconnected", this._onDisconnected);
    notifyChar?.removeEventListener?.("characteristicvaluechanged", this._onNotification);
    try {
      device?.gatt?.disconnect?.();
    } catch (_) {}
  }

  _onDisconnected = () => {
    this.disconnect();
    this.handlers.onDisconnect?.();
  };

  _send(packets) {
    const run = async () => {
      for (const packet of packets) {
        if (!this.writeChar) throw new Error("The timer is not connected.");
        await this.writeChar.writeValue(packet);
      }
    };
    this.writes = this.writes.then(run, run);
    return this.writes;
  }

  async _sayHello(mac) {
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), HELLO_WAIT_MS);
      this.onAnswer = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
    await this._send(encodeTimerHello(mac, this.device?.name));
    const answered = await answer;
    this.onAnswer = null;
    return answered;
  }

  _onNotification = (event) => {
    const value = event?.target?.value;
    const message = value ? this.reader.push(value) : null;
    if (!message) return;
    this.onAnswer?.();

    if (message.type === "record") {
      // Unacknowledged records are sent again.
      this._send(encodeTimerAck(message)).catch(() => {});
      this._finish(message.ms);
      return;
    }
    if (message.type !== "status") return;

    switch (message.state) {
      case "idle":
        this._emitIdle(GanTimerState.IDLE);
        break;
      case "inspection":
        this._emitIdle(GanTimerState.HANDS_OFF);
        break;
      case "ready":
        this._emitIdle(GanTimerState.GET_SET);
        break;
      case "running":
        if (this.running) break;
        clearTimeout(this.finishTimer);
        this.finishTimer = null;
        this.running = true;
        this._emit({ state: GanTimerState.RUNNING, elapsedMs: message.ms === NO_TIME ? 0 : message.ms || 0 });
        break;
      case "finished":
        if (!this.running || this.finishTimer) break;
        this.finishTimer = setTimeout(() => {
          this._finish(message.ms);
          this.finishTimer = null;
          this.running = false;
        }, FINAL_TIME_WAIT_MS);
        // Stop the clock on screen now; the time that counts follows.
        if (message.ms && message.ms !== NO_TIME) {
          this._emit({ state: GanTimerState.FINISHED, pendingMs: message.ms });
        }
        break;
      case "stopped":
        this._finish(message.ms);
        break;
      case "off":
        this._onDisconnected();
        break;
      default:
        break;
    }
  };

  _emit(event) {
    this.handlers.onState?.(event);
  }

  // Not running: a reset mid-solve lands here too, and drops that solve. One
  // that already finished and awaits its final time still counts.
  _emitIdle(state) {
    if (!this.finishTimer) this.running = false;
    this._emit({ state });
  }

  // Only a solve we saw start is reported, and once: the timer sends its
  // result two or three ways, and repeats old records after reconnecting.
  _finish(ms) {
    if (!this.running || !ms || ms === NO_TIME) return;
    clearTimeout(this.finishTimer);
    this.finishTimer = null;
    this.running = false;
    this._emit({ state: GanTimerState.STOPPED, recordedTime: { asTimestamp: ms } });
  }
}
