// src/components/SmartCube3D/SmartCube3D.js
//
// Live 3D view of a connected smart cube, drawn with our own Cube3D (CSS 3D).
//
//  - Moves: parent calls addMove(token); turns are queued and animated with an
//    ease-out, and sped up smoothly (per frame) as moves queue up, so fast
//    turning stays animated instead of jumping.
//  - State: setFacelets(facelets) snaps to the cube's real state (on connect,
//    or whenever the cube reports it), resetToSolved() to solved. A report that
//    matches what the queued turns already lead to (MoYu reports state after
//    every move) is ignored, so it never cuts a turn short.
//  - Gyro: setQuaternion(q) turns the whole cube, eased toward each reading
//    (sensor packets arrive in bursts). Orientation is shown relative
//    to "home" (the first reading, or when the user presses Set orientation),
//    measured in the cube's own axes at home, so holding it white-up/green-front
//    when setting home makes the screen match the hand.
//
// Imperative API (ref): addMove, resetToSolved, setFacelets, setHome, setQuaternion.

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import Cube3D from "../Cube3D/Cube3D";
import { SOLVED, applyMove, parseToken } from "../../smart/recon/cube3";
import "./SmartCube3D.css";

const QUARTER_MS = 150;
const HALF_MS = 210;
const MIN_MS = 45; // fastest a turn is drawn while catching up
const SNAP_QUEUE = 16; // beyond this, apply moves without animating
const GYRO_TAU_MS = 40; // gyro smoothing time constant

// Ease-out: the turn starts at speed (the cube already reported it) and lands softly.
const ease = (f) => 1 - Math.pow(1 - f, 3);

function turnMs(token, backlog) {
  const p = parseToken(token);
  const base = p && p.amount === 2 ? HALF_MS : QUARTER_MS;
  return Math.max(MIN_MS, base / (1 + 0.7 * backlog));
}

// gan-web-bluetooth reports orientation with +X red (R), +Y blue (B), +Z white
// (U). Our cube frame is x = R, y = U, z = F, so (x, y, z) -> (x, z, -y).
function toCubeFrame(q) {
  return { x: q.x, y: q.z, z: -q.y, w: q.w };
}

function normalize(q) {
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

const conj = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

// Spherical interpolation a -> b by t (shortest way round).
function slerp(a, b, t) {
  let { x, y, z, w } = b;
  let d = a.x * x + a.y * y + a.z * z + a.w * w;
  if (d < 0) {
    x = -x; y = -y; z = -z; w = -w; d = -d;
  }
  if (d > 0.9995) {
    return normalize({
      x: a.x + (x - a.x) * t,
      y: a.y + (y - a.y) * t,
      z: a.z + (z - a.z) * t,
      w: a.w + (w - a.w) * t,
    });
  }
  const th = Math.acos(d);
  const s = Math.sin(th);
  const ka = Math.sin((1 - t) * th) / s;
  const kb = Math.sin(t * th) / s;
  return { x: a.x * ka + x * kb, y: a.y * ka + y * kb, z: a.z * ka + z * kb, w: a.w * ka + w * kb };
}

const quatDot = (a, b) => Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);

function mul(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

const SmartCube3D = forwardRef(function SmartCube3D(
  { className = "", showHomeButton = true, initialState = null, placement = "timer" },
  ref
) {
  const cubeRef = useRef(null);
  // The view can mount after the cube first reported its state.
  const stateRef = useRef(
    initialState && String(initialState).length === 54 ? String(initialState) : SOLVED
  );
  const queueRef = useRef([]);
  const currentRef = useRef(null); // { token, f } f = linear progress 0..1
  const rafRef = useRef(0);
  const lastFrameRef = useRef(null);

  const lastQuatRef = useRef(null);
  const homeRef = useRef(null);
  const gyroRafRef = useRef(0);
  const shownQuatRef = useRef(null); // orientation on screen, eased toward the target
  const gyroLastRef = useRef(null);

  // Only the first state goes through props; after that the view is driven
  // through the ref (a parent re-render mid-turn must not redraw it).
  const [mountState] = useState(stateRef.current);
  const compact = String(className).includes("compact");
  const hud = placement === "hud";
  // Only cubes with a gyro need "Set orientation"; show it once one reports.
  const [hasGyro, setHasGyro] = useState(false);
  const hasGyroRef = useRef(false);

  const settle = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    lastFrameRef.current = null;
    queueRef.current = [];
    currentRef.current = null;
  };

  // States the view will pass through: now, after the current turn, after each queued one.
  const upcomingStates = () => {
    const out = [stateRef.current];
    let s = stateRef.current;
    const pending = currentRef.current ? [currentRef.current.token] : [];
    for (const t of pending.concat(queueRef.current)) {
      s = applyMove(s, t);
      out.push(s);
    }
    return out;
  };

  const frame = (now) => {
    rafRef.current = 0;
    const dt = Math.min(50, Math.max(0, now - (lastFrameRef.current ?? now)));
    lastFrameRef.current = now;
    let budget = dt;
    for (;;) {
      if (!currentRef.current) {
        const token = queueRef.current.shift();
        if (!token) {
          lastFrameRef.current = null;
          cubeRef.current?.draw(stateRef.current);
          return;
        }
        if (queueRef.current.length >= SNAP_QUEUE) {
          stateRef.current = applyMove(stateRef.current, token);
          continue;
        }
        currentRef.current = { token, f: 0 };
        // A turn started this frame shows its first step now.
        if (budget <= 0) budget = 8;
      }
      const cur = currentRef.current;
      // Duration follows the backlog every frame, so a burst speeds up the turn in flight.
      const d = turnMs(cur.token, queueRef.current.length);
      cur.f += budget / d;
      if (cur.f >= 1) {
        budget = (cur.f - 1) * d;
        stateRef.current = applyMove(stateRef.current, cur.token);
        currentRef.current = null;
        if (queueRef.current.length) continue;
        cubeRef.current?.draw(stateRef.current);
        lastFrameRef.current = null;
        return;
      }
      cubeRef.current?.draw(stateRef.current, { token: cur.token, fraction: ease(cur.f) });
      rafRef.current = requestAnimationFrame(frame);
      return;
    }
  };

  const kick = () => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(frame);
  };

  const gyroTarget = () => {
    const q = lastQuatRef.current;
    if (!q) return null;
    return normalize(mul(conj(homeRef.current || q), q));
  };

  const applyGyro = (now) => {
    gyroRafRef.current = 0;
    const target = gyroTarget();
    if (!target) return;
    const prev = shownQuatRef.current;
    const dt = Math.min(100, Math.max(0, now - (gyroLastRef.current ?? now - 16)));
    gyroLastRef.current = now;
    let shown = target;
    if (prev) {
      const t = 1 - Math.exp(-dt / GYRO_TAU_MS);
      shown = normalize(slerp(prev, target, t));
    }
    // Close enough (~0.3 degrees): land on the reading and stop until the next one.
    const done = quatDot(shown, target) > 0.999996;
    if (done) shown = target;
    shownQuatRef.current = shown;
    cubeRef.current?.setOrientation(shown);
    if (done) gyroLastRef.current = null;
    else gyroRafRef.current = requestAnimationFrame(applyGyro);
  };

  const scheduleGyro = () => {
    if (!gyroRafRef.current) gyroRafRef.current = requestAnimationFrame(applyGyro);
  };

  const setHome = () => {
    if (lastQuatRef.current) {
      homeRef.current = { ...lastQuatRef.current };
      // Jump straight to home rather than spinning there.
      shownQuatRef.current = null;
      scheduleGyro();
    }
  };

  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current);
      cancelAnimationFrame(gyroRafRef.current);
    },
    []
  );

  useImperativeHandle(ref, () => ({
    addMove(token) {
      const t = String(token || "").trim();
      if (!parseToken(t)) return;
      queueRef.current.push(t);
      kick();
    },
    resetToSolved() {
      // Already heading to solved (the last turn is still drawing): let it land.
      const ahead = upcomingStates();
      if (ahead[ahead.length - 1] === SOLVED) return;
      settle();
      stateRef.current = SOLVED;
      cubeRef.current?.draw(SOLVED);
    },
    setFacelets(facelets) {
      const f = String(facelets || "");
      if (f.length !== 54) return;
      // A report the queued turns already reach (or that the view is passing
      // through) is in step: don't cut the animation short.
      if (upcomingStates().includes(f)) return;
      settle();
      stateRef.current = f;
      cubeRef.current?.draw(f);
    },
    setHome,
    setQuaternion(raw) {
      if (!raw || ![raw.x, raw.y, raw.z, raw.w].every(Number.isFinite)) return;
      const q = normalize(toCubeFrame(raw));
      lastQuatRef.current = q;
      if (!homeRef.current) homeRef.current = { ...q };
      if (!hasGyroRef.current) {
        hasGyroRef.current = true;
        setHasGyro(true);
      }
      scheduleGyro();
    },
  }));

  return (
    <div className={`smart-cube-3d ${hud ? "smart-cube-3d--hud" : ""} ${className}`}>
      <div className="smart-cube-3d__stage">
        <Cube3D ref={cubeRef} state={mountState} size={hud ? 124 : compact ? 110 : 160} />
      </div>
      {showHomeButton && hasGyro && (
        <button
          type="button"
          className="smart-cube-3d__home"
          onClick={setHome}
          title="Hold the cube white-up, green-front and press to line the view up"
        >
          Set orientation
        </button>
      )}
    </div>
  );
});

export default SmartCube3D;
