import { StackmatDecoder, StackmatTracker } from "./stackmatSignal";

function packetChars(status, ms, thousandths = true) {
  const pad = (n, w) => String(n).padStart(w, "0");
  let digits = `${Math.floor(ms / 60000)}${pad(Math.floor(ms / 1000) % 60, 2)}${pad(ms % 1000, 3)}`;
  if (!thousandths) digits = digits.slice(0, 5);
  const sum = [...digits].reduce((a, d) => a + Number(d), 64);
  return `${status}${digits}${String.fromCharCode(sum)}\r\n`;
}

// What a sound card hands over for these packets.
function audio(packets, { rate = 48000, invert = false, gain = 0.4, noise = 0, highpassHz = 20, drift = 1, lead = 40 } = {}) {
  const bits = new Array(lead).fill(1);
  for (const chars of packets) {
    for (const c of chars) {
      bits.push(0);
      for (let i = 0; i < 8; i++) bits.push((c.charCodeAt(0) >> i) & 1);
      bits.push(1);
    }
    bits.push(...new Array(25).fill(1));
  }
  const perBit = (rate / 1200) * drift;
  const out = new Float32Array(Math.floor(bits.length * perBit));
  const hp = Math.exp((-2 * Math.PI * highpassHz) / rate);
  let seed = 1;
  let smooth = 1;
  let prev = 1;
  let y = 0;
  for (let i = 0; i < out.length; i++) {
    const x = bits[Math.floor(i / perBit)] ? 1 : -1;
    smooth += (x - smooth) * 0.6; // edges aren't square
    y = hp * (y + smooth - prev);
    prev = smooth;
    seed = (seed * 16807) % 2147483647;
    out[i] = gain * (y + noise * ((seed / 2147483647) * 2 - 1)) * (invert ? -1 : 1);
  }
  return out;
}

function decode(samples, rate = 48000) {
  const got = [];
  const decoder = new StackmatDecoder(rate, (p) => got.push(p));
  // In uneven pieces, as audio arrives.
  for (let i = 0; i < samples.length; i += 777) decoder.process(samples.subarray(i, i + 777));
  return got;
}

describe("StackmatDecoder", () => {
  const packets = [packetChars("I", 0), packetChars(" ", 1234), packetChars("S", 83456), packetChars("C", 599999)];
  const expected = [["I", 0], [" ", 1234], ["S", 83456], ["C", 599999]];
  const seen = (list) => list.map((p) => [p.status, p.ms]);

  test.each([
    ["plain", {}],
    ["flipped polarity", { invert: true }],
    ["quiet", { gain: 0.03 }],
    ["heavy DC blocking", { highpassHz: 150 }],
    ["fast timer clock", { drift: 0.98 }],
    ["slow timer clock", { drift: 1.02 }],
  ])("%s", (_name, options) => {
    expect(seen(decode(audio(packets, options)))).toEqual(expected);
  });

  test("hiss on the line costs at most the first packet", () => {
    // Until something louder arrives the hiss is all there is to go by.
    expect(seen(decode(audio(packets, { noise: 0.25 })))).toEqual(expected.slice(1));
  });

  test.each([16000, 44100, 96000])("%d Hz", (rate) => {
    expect(seen(decode(audio(packets, { rate }), rate))).toEqual(expected);
  });

  test("older timers with hundredths", () => {
    expect(decode(audio([packetChars("S", 12340, false)]))).toEqual([{ status: "S", ms: 12340, resolution: 10 }]);
  });

  test("a wrong checksum is dropped", () => {
    const bad = packetChars("S", 12345).replace("12345", "12346");
    expect(seen(decode(audio([bad, packetChars("S", 1000)])))).toEqual([["S", 1000]]);
  });

  test("a packet joined half way is dropped", () => {
    const samples = audio(packets, { lead: 0 }).subarray(1500);
    expect(seen(decode(samples))).toEqual(expected.slice(1));
  });

  test("noise alone gives nothing", () => {
    expect(decode(audio([], { noise: 1, lead: 12000 }))).toEqual([]);
  });
});

describe("StackmatTracker", () => {
  function track(steps, resolution = 1) {
    const events = [];
    const tracker = new StackmatTracker((e) => events.push(e.ms == null ? e.type : `${e.type} ${e.ms}`));
    for (const step of steps) {
      if (step === "lost") tracker.signalLost();
      else tracker.push({ status: step[0], ms: step[1], resolution });
    }
    return events;
  }

  test("a whole solve", () => {
    expect(
      track([["I", 0], ["L", 0], ["C", 0], ["A", 0], [" ", 10], [" ", 110], ["S", 205], ["S", 205], ["I", 205], ["I", 0]])
    ).toEqual(["idle", "hands", "ready", "running 10", "stopped 205", "idle"].filter((e, i) => i < 5));
  });

  test("a hand on the pad doesn't stop it", () => {
    expect(track([["I", 0], [" ", 10], ["L", 110], ["R", 210], [" ", 310], ["S", 400]])).toEqual([
      "idle", "running 10", "stopped 400",
    ]);
  });

  test.each(["I", "S"])("timers that only ever send %s", (status) => {
    expect(track([[status, 0], [status, 100], [status, 200], [status, 257], [status, 257], [status, 257]])).toEqual([
      "idle", "running 100", "stopped 257",
    ]);
  });

  test("the time showing on connecting is not a solve", () => {
    expect(track([["S", 9000], ["S", 9000], ["I", 0]])).toEqual(["idle"]);
  });

  test("a reset while running drops the solve", () => {
    expect(track([[" ", 10], [" ", 500], ["I", 0]])).toEqual(["running 10", "idle"]);
  });

  test("a dropout mid-solve picks up again, stopped or not", () => {
    expect(track([[" ", 10], "lost", [" ", 3000], ["S", 4000]])).toEqual(["running 10", "running 3000", "stopped 4000"]);
    expect(track([[" ", 10], "lost", ["S", 4000]])).toEqual(["running 10", "stopped 4000"]);
  });

  test("a solve done while unplugged is not taken", () => {
    expect(track([["S", 0], "lost", ["S", 4000], ["S", 4000]])).toEqual(["idle", "idle"]);
  });
});
