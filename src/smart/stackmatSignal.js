// src/smart/stackmatSignal.js
//
// Reads a Stackmat timer's data port from audio samples. No browser APIs here:
// stackmatClient.js feeds it.
//
// The port sends 1200 baud serial (8 data bits, no parity, 1 stop bit), about
// ten packets a second with a quiet gap between them:
//   <status> <m> <s> <s> <h> <h> [<t>] <checksum> <CR> <LF>
// Digits are ASCII; older timers stop at hundredths, newer ones add the
// thousandths. checksum = 64 + the sum of the digits. status is one of
//   I idle  A about to start (green light)  ' ' running  S stopped
//   L / R / C  left / right / both hands down
//
// A sound card doesn't pass the levels through: it blocks DC, so a long level
// sags back to zero, and it may flip the polarity. What survives is the edges,
// so those set the level, and the resting level is whichever one lasts longer
// than any character can.

const BAUD = 1200;
const STATUSES = "IA SLRC";
const IDLE_BITS = 11; // a character is at most 10 bits at one level
const MIN_EDGE = 0.01; // full scale is 1; below this is noise
const PEAK_HOLD_S = 0.5;

function parsePacket(chars) {
  const digits = chars.slice(1, -1).map((c) => c - 48);
  if (digits.some((d) => d < 0 || d > 9)) return null;
  if (chars[chars.length - 1] !== 64 + digits.reduce((a, b) => a + b, 0)) return null;
  const status = String.fromCharCode(chars[0]);
  if (!STATUSES.includes(status)) return null;
  const [m, s10, s1, t, h, k = 0] = digits;
  return {
    status,
    ms: m * 60000 + (s10 * 10 + s1) * 1000 + t * 100 + h * 10 + k,
    resolution: digits.length === 6 ? 1 : 10,
  };
}

/** Samples in, packets out: { status, ms, resolution }. */
export class StackmatDecoder {
  constructor(sampleRate, onPacket) {
    this.onPacket = onPacket;
    this.bit = sampleRate / BAUD;
    this.lag = Math.max(1, Math.round(this.bit / 6));
    this.recent = new Float32Array(this.lag);
    this.at = 0;
    this.peak = MIN_EDGE;
    this.peakDecay = Math.exp(-1 / (PEAK_HOLD_S * sampleRate));

    this.level = 0;
    this.held = 0; // samples at this level
    this.idle = null; // resting level, once known
    this.charAge = -1; // samples since the start bit, -1 between characters
    this.bitsRead = 0;
    this.value = 0;
    this.chars = [];
    this.skip = true; // ignore characters until the next gap
  }

  process(samples) {
    for (let i = 0; i < samples.length; i++) this._sample(samples[i]);
  }

  _sample(x) {
    const step = x - this.recent[this.at];
    this.recent[this.at] = x;
    this.at = (this.at + 1) % this.lag;

    const size = Math.abs(step);
    this.peak = Math.max(size, MIN_EDGE, this.peak * this.peakDecay);

    this.held += 1;
    if (size >= MIN_EDGE && size > this.peak * 0.5) {
      const level = step > 0 ? 1 : 0;
      // An edge to the level we thought it was resting at: it was resting at
      // the other one (nothing shows which until the first edge).
      const misjudged = level === this.level && this.held > this.bit * IDLE_BITS;
      if (misjudged) this.idle = 1 - level;
      if (level !== this.level || misjudged) {
        this.level = level;
        this.held = 0;
        if (this.charAge < 0 && this.idle !== null && level !== this.idle) {
          this.charAge = 0;
          this.bitsRead = 0;
          this.value = 0;
          return;
        }
      }
    }

    if (this.held > this.bit * IDLE_BITS) {
      this.idle = this.level;
      this.charAge = -1;
      this.chars = [];
      this.skip = false;
      return;
    }

    if (this.charAge < 0) return;
    this.charAge += 1;
    // The middle of each data bit, then of the stop bit.
    if (this.charAge < (this.bitsRead + 1.5) * this.bit) return;
    const mark = this.level === this.idle ? 1 : 0;
    if (this.bitsRead < 8) {
      this.value |= mark << this.bitsRead;
      this.bitsRead += 1;
      return;
    }
    this.charAge = -1;
    if (mark) this._char(this.value);
    else this.skip = true;
  }

  _char(value) {
    if (this.skip) return;
    this.chars.push(value);
    // The checksum is above any digit, so it can't be taken for one: it ends
    // the packet at 7 characters (hundredths) or 8 (thousandths).
    if (this.chars.length < 7 || (this.chars.length === 7 && value < 64)) return;
    const packet = parsePacket(this.chars);
    this.skip = true;
    if (packet) this.onPacket(packet);
  }
}

/**
 * Packets in, what the timer did out:
 *   { type: "idle" | "hands" | "ready" }
 *   { type: "running", ms }  { type: "stopped", ms }
 * Not every timer sends the status letters (some say I or S throughout), so a
 * time that is counting up also means running, and one that has settled means
 * stopped. Only a solve seen running is ever reported as stopped, so the time
 * left on the display when connecting isn't taken for a new solve.
 */
export class StackmatTracker {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.prev = null;
    this.running = false;
    this.resting = null;
    this.lost = false;
  }

  /** The signal went away (timer off, cable out). */
  signalLost() {
    this.lost = true;
    this.resting = null;
    // Mid-solve, keep the thread: the timer runs on and may come back.
    if (!this.running) this.prev = null;
  }

  push(packet) {
    const { status, ms, resolution } = packet;
    const prev = this.prev;
    const wasRunning = this.running;
    this.prev = packet;

    const unit = Math.max(resolution, prev?.resolution || 1);
    const counting = !!prev && Math.floor(ms / unit) > Math.floor(prev.ms / unit);
    const running = status === " " || (counting && (status !== "S" || prev.status === "S"));
    const resumed = this.lost;
    this.lost = false;

    if (running) {
      this.running = true;
      this.resting = null;
      if (!wasRunning || resumed) this.onEvent({ type: "running", ms });
      return;
    }

    this.running = false;
    if (wasRunning && ms > 0 && ms >= prev.ms) {
      this.resting = "idle";
      this.onEvent({ type: "stopped", ms });
      return;
    }
    const resting = status === "A" ? "ready" : "LRC".includes(status) ? "hands" : "idle";
    if (resting !== this.resting) {
      this.resting = resting;
      this.onEvent({ type: resting });
    }
  }
}
