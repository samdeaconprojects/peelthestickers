// src/smart/stackmatClient.js
//
// A wired Stackmat timer, plugged into an audio input with a 3.5 mm cable.
// Same surface and events as GanTimerClient, so GanTimerContext drives either.
// Reading the signal itself: stackmatSignal.js.

import { GanTimerState } from "gan-web-bluetooth";
import { StackmatDecoder, StackmatTracker } from "./stackmatSignal";

const INPUT_KEY = "pts.stackmat.input";
// Packets come about ten times a second.
const SIGNAL_LOST_MS = 1500;
const CHUNK = 1024;

// Runs in the audio thread: averages the channels and posts them in chunks.
// (Kept as text so it needs no separate file from the build.)
const WORKLET = `
registerProcessor("pts-stackmat", class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${CHUNK}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0];
    if (!ch.length) return true;
    for (let i = 0; i < ch[0].length; i++) {
      let v = 0;
      for (let c = 0; c < ch.length; c++) v += ch[c][i];
      this.buf[this.n++] = v / ch.length;
      if (this.n === ${CHUNK}) {
        this.port.postMessage(this.buf, [this.buf.buffer]);
        this.buf = new Float32Array(${CHUNK});
        this.n = 0;
      }
    }
    return true;
  }
});`;

// The chosen input belongs to this browser (its ids mean nothing elsewhere),
// so it is kept here and not in the synced settings.
export function getStackmatInput() {
  try {
    return window.localStorage?.getItem(INPUT_KEY) || "";
  } catch (_) {
    return "";
  }
}

export function setStackmatInput(deviceId) {
  try {
    if (deviceId) window.localStorage?.setItem(INPUT_KEY, deviceId);
    else window.localStorage?.removeItem(INPUT_KEY);
  } catch (_) {}
}

/** Why this browser can't read a Stackmat, or "" when it can. */
export function stackmatUnavailableReason() {
  if (navigator?.mediaDevices?.getUserMedia && typeof AudioWorkletNode === "function") return "";
  return "This browser can't read a Stackmat timer. Open this site in an up-to-date Chrome, Edge, Firefox or Safari.";
}

function openInput(deviceId) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      // Voice processing would wreck the signal.
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  });
}

function audioErrorMessage(err) {
  switch (err?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "The Stackmat is read through your audio input. Allow the microphone for this site, then connect again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "That audio input isn't there. Plug the timer in, or pick another input in Settings › Timer.";
    case "NotReadableError":
      return "Another app is using that audio input. Close it, then connect again.";
    default:
      return err?.message || "Couldn't open the audio input.";
  }
}

/**
 * Audio inputs as [{ id, label }]. Browsers only name them once the microphone
 * is allowed, so this asks for it when `ask` is set.
 */
export async function listStackmatInputs({ ask = false } = {}) {
  if (!navigator?.mediaDevices?.enumerateDevices) return [];
  let stream = null;
  try {
    if (ask) stream = await openInput("");
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.label)
      .map((d) => ({ id: d.deviceId, label: d.label }));
  } catch (err) {
    throw new Error(audioErrorMessage(err));
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
  }
}

const TRACKER_STATES = {
  idle: GanTimerState.IDLE,
  hands: GanTimerState.HANDS_ON,
  ready: GanTimerState.GET_SET,
};

export class StackmatClient {
  constructor() {
    this.context = null;
    this.stream = null;
    this.node = null;
    this.watchdog = null;
    this.lastPacketAt = 0;
    this.hasSignal = false;
  }

  /** Resolves once listening; onSignal(true) follows when a timer is heard. */
  async connect({ onState, onDisconnect, onSignal } = {}) {
    const unavailable = stackmatUnavailableReason();
    if (unavailable) throw new Error(unavailable);

    const tracker = new StackmatTracker((event) => {
      if (event.type === "running") {
        onState?.({ state: GanTimerState.RUNNING, elapsedMs: event.ms });
      } else if (event.type === "stopped") {
        onState?.({ state: GanTimerState.STOPPED, recordedTime: { asTimestamp: event.ms } });
      } else {
        onState?.({ state: TRACKER_STATES[event.type] });
      }
    });

    let moduleUrl = null;
    try {
      // Created first, while the click that asked for this still counts.
      this.context = new AudioContext();
      this.stream = await openInput(getStackmatInput());
      moduleUrl = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
      await this.context.audioWorklet.addModule(moduleUrl);
      await this.context.resume();

      const decoder = new StackmatDecoder(this.context.sampleRate, (packet) => {
        this.lastPacketAt = Date.now();
        if (!this.hasSignal) {
          this.hasSignal = true;
          onSignal?.(true);
        }
        tracker.push(packet);
      });
      this.node = new AudioWorkletNode(this.context, "pts-stackmat", { numberOfOutputs: 1 });
      this.node.port.onmessage = (event) => decoder.process(event.data);
      this.context.createMediaStreamSource(this.stream).connect(this.node);
      // Outputs silence; being connected is what keeps the node running.
      this.node.connect(this.context.destination);
    } catch (err) {
      await this.disconnect();
      throw new Error(audioErrorMessage(err));
    } finally {
      if (moduleUrl) URL.revokeObjectURL(moduleUrl);
    }

    const openedAt = Date.now();
    let toldQuiet = false;
    this.watchdog = setInterval(() => {
      if (Date.now() - Math.max(this.lastPacketAt, openedAt) < SIGNAL_LOST_MS) {
        toldQuiet = false;
        return;
      }
      if (toldQuiet) return;
      toldQuiet = true;
      this.hasSignal = false;
      tracker.signalLost();
      onSignal?.(false);
    }, 250);

    this.stream.getAudioTracks()[0]?.addEventListener("ended", () => {
      this.disconnect();
      onDisconnect?.();
    });
    return true;
  }

  async disconnect() {
    clearInterval(this.watchdog);
    this.watchdog = null;
    if (this.node) this.node.port.onmessage = null;
    this.node = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    const { context } = this;
    this.context = null;
    this.hasSignal = false;
    this.lastPacketAt = 0;
    try {
      await context?.close();
    } catch (_) {}
  }
}
