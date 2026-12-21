// src/components/Timer/SolveStepBar.js
//
// After a smart-cube solve: one bar with a segment per step (cross, F2L pairs,
// OLL, PLL / Roux blocks), sized by time, the outlined start of each segment
// being the pause before it (recognition) and the filled rest the execution,
// each with its time inside when it fits. Each segment shows what fits of: the cross colour
// or the pair's colours, the step (with its OLL / PLL case) and its time.
// Each segment's time is recognition + execution (the outlined pause before
// the step's first move, then first move to last); the first step has no
// recognition, being timed from the first move. Hovering (or tapping) a
// segment shows all of it with that split, moves, TPS, the moves themselves, and how the step compares with
// the same step in the user's other solves.
//
// Steps whose section is switched on in Settings (Cross / F2L / OLL / PLL,
// the Roux blocks sharing those switches) get their label outside the bar
// instead, tied to the segment by a leader line like the tag breakdown's
// callouts, alternating above and below; the moves of the step can go under
// it. Sections switched off keep the in-bar text and the hover card.
//
// Rendered by Timer: into the slot App keeps above the averages when there is
// one (#pts-stepbar-slot), else just under the time.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { analyzeSolve } from "../../smart/recon/analyze";
import { readSmartRecord } from "../../smart/recon/solveRecord";
import {
  MIN_SAMPLES,
  buildRecognitionRanker,
  buildStepRanker,
  rankColour,
  useReconPool,
} from "../../smart/recon/stepStats";
import { buildStepAverages, formatDelta } from "../../smart/recon/splits";
import { faceHex, useCubeColors } from "../../utils/cubeColors";
import { useSettings } from "../../contexts/SettingsContext";
import "./SolveStepBar.css";

export const STEP_BAR_SLOT_ID = "pts-stepbar-slot";

const SHORT = { cross: "Cross", fb: "FB", sb: "SB", cmll: "CMLL", lse: "LSE", oll: "OLL", pll: "PLL" };

const fmt = (ms) => (Number.isFinite(ms) ? (ms / 1000).toFixed(2) : "–");

function shortLabel(step) {
  if (SHORT[step.key]) {
    // XCross & co: keep the long name when the step covers more than one key.
    return step.keys?.length > 1 ? step.label : SHORT[step.key];
  }
  return step.label;
}

// "T perm" -> "T", "OLL 27 · Sune" -> "27 · Sune", "OLL 45" -> "45", "skip" -> "skip".
function shortCase(step) {
  const c = step.caseName;
  if (!c) return null;
  if (c === "skip") return "skip";
  return c.replace(/ perm$/, "").replace(/^OLL /, "").replace(/ OLL$/, "").replace(/-shape$/, "");
}

function caseText(step) {
  if (!step.caseName) return null;
  return step.caseName === "skip" ? `${step.label} skip` : step.caseName;
}

function compareText(p, what) {
  if (!p) return null;
  if (p.rank01 == null) {
    const more = Math.max(1, MIN_SAMPLES - p.n);
    return `${what}: ${more} more solve${more === 1 ? "" : "s"} to compare`;
  }
  const of = `${p.n + 1} solves`;
  if (p.rank01 === 0) return `${what}: fastest of ${of}`;
  if (p.rank01 === 1) return `${what}: slowest of ${of}`;
  return `${what}: faster than ${Math.round((1 - p.rank01) * 100)}% of ${p.n}`;
}

function smartOf(solve) {
  const tags = solve?.tags || solve?.Tags || {};
  return tags.SmartCube || solve?.SmartCube || null;
}

// What a step is judged against on the bar, most specific first: the same alg
// (when the case is solved more than one way), the same case, the step.
function headlineAvg(a) {
  if (!a) return null;
  if (a.alg && a.alg.mean != null) return { ...a.alg, label: "this alg" };
  if (a.case && a.case.mean != null) return { ...a.case, label: a.case.name };
  if (a.step && a.step.mean != null) return { ...a.step, label: "avg" };
  return null;
}

// Which Settings switch labels a step's segment outside the bar.
const LABEL_SETTING = {
  cross: "stepBarLabelCross",
  fb: "stepBarLabelCross",
  f2l: "stepBarLabelF2L",
  sb: "stepBarLabelF2L",
  oll: "stepBarLabelOLL",
  cmll: "stepBarLabelOLL",
  pll: "stepBarLabelPLL",
  lse: "stepBarLabelPLL",
};

export const STEP_BAR_LABEL_SETTINGS = [
  { key: "stepBarLabelCross", label: "Cross / First Block" },
  { key: "stepBarLabelF2L", label: "F2L Pairs / Second Block" },
  { key: "stepBarLabelOLL", label: "OLL / CMLL" },
  { key: "stepBarLabelPLL", label: "PLL / LSE" },
];

// Outside labels: a gap for the leader lines between the bar and each row,
// room between neighbours, and how wide the moves line may run before wrapping.
const LEADER_GAP = 11;
const LABEL_GAP = 10;
const MOVES_MAX = 200;
// Narrowest recognition / execution part that still holds its time.
const PART_TIME_MIN = 34;
const CHIP_W = { cross: 11, pair: 20 };

let measureCtx = null;
function textWidth(text, font) {
  if (!text) return 0;
  if (!measureCtx && typeof document !== "undefined") {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

// How much a label holds, most first: everything, then name + time (+ moves),
// then name + time, then the time alone, used when a row runs out of room.
const LEVELS = [
  { chips: true, caseName: true, delta: true, moves: true, name: true },
  { chips: false, caseName: false, delta: false, moves: true, name: true },
  { chips: false, caseName: false, delta: false, moves: false, name: true },
  { chips: false, caseName: false, delta: false, moves: false, name: false },
];

function labelWidth(parts, level, showMoves) {
  const L = LEVELS[level];
  const pieces = [];
  if (L.chips && parts.chipWidth) pieces.push(parts.chipWidth);
  if (L.name) pieces.push(textWidth(parts.name, "800 12.5px Jost, sans-serif"));
  if (L.name && L.caseName && parts.caseName) pieces.push(textWidth(parts.caseName, "600 11.5px Jost, sans-serif"));
  pieces.push(textWidth(parts.time, "900 12.5px Jost, sans-serif"));
  if (L.delta && parts.delta) pieces.push(textWidth(parts.delta, "800 10.5px Jost, sans-serif") + 8);
  const head = pieces.reduce((a, b) => a + b, 0) + 5 * (pieces.length - 1);
  const moves =
    showMoves && L.moves && parts.moves
      ? Math.min(MOVES_MAX, textWidth(parts.moves, "500 10.5px JetBrains Mono, monospace") + 2)
      : 0;
  return Math.ceil(Math.max(head, moves)) + 12;
}

// Spread one row of labels along the bar: each centred on its segment where
// it can be, pushed apart to keep LABEL_GAP between them, kept inside the bar.
function spreadRow(items, width) {
  const lefts = items.map((it) => it.mid - it.w / 2);
  for (let k = 0; k < items.length; k += 1) {
    const min = k ? lefts[k - 1] + items[k - 1].w + LABEL_GAP : 0;
    lefts[k] = Math.max(lefts[k], min);
  }
  for (let k = items.length - 1; k >= 0; k -= 1) {
    const max = k < items.length - 1 ? lefts[k + 1] - LABEL_GAP - items[k].w : width - items[k].w;
    lefts[k] = Math.max(0, Math.min(lefts[k], max));
  }
  return lefts;
}

function rowFits(items, width) {
  return items.reduce((a, it) => a + it.w, 0) + LABEL_GAP * Math.max(0, items.length - 1) <= width;
}

const deltaClass = (d) => (d < 0 ? "is-faster" : "is-slower");

// Same colouring as the reconstruction in the solve detail: each step against
// the same step in the user's other solves, green (faster) to red (slower).
function stepColourStyle(p) {
  if (!p) return undefined;
  return { "--ssb-step": rankColour(p.rank01) };
}

// Colour chips for a step: the cross colour on the cross, each pair's two
// colours on its F2L step (several pairs when one step finished more).
function StepColours({ step, analysis, colors }) {
  const chips = [];
  if (step.keys?.includes("cross") && analysis.bottomColour) {
    chips.push(
      <span key="x" className="solveStepBar__chip" title={`${analysis.bottomColour} cross`}>
        <span className="solveStepBar__chipDot" style={{ background: colors[analysis.bottomColour] }} />
      </span>
    );
  }
  (step.slots || []).forEach((faces, i) => {
    chips.push(
      <span key={i} className="solveStepBar__chip" title="Pair colours">
        {faces.map((f) => (
          <span key={f} className="solveStepBar__chipDot" style={{ background: faceHex(colors, f) }} />
        ))}
      </span>
    );
  });
  return chips.length ? <span className="solveStepBar__chips">{chips}</span> : null;
}

export default function SolveStepBar({ solve, variant = "slot" }) {
  const smart = smartOf(solve);
  const tags = solve?.tags || solve?.Tags || {};
  const method = tags.Method || "";
  const event = solve?.event || solve?.Event || "";
  const colors = useCubeColors();
  const { settings } = useSettings() || {};
  const showMoves = settings?.stepBarLabelMoves === true;

  const analysis = useMemo(() => {
    const record = readSmartRecord(smart);
    if (!record) return null;
    try {
      return analyzeSolve({ startState: record.startState, moves: record.moves, method });
    } catch (_) {
      return null;
    }
  }, [smart, method]);

  const pool = useReconPool();
  const { perf, recogPerf, avgs } = useMemo(() => {
    if (!analysis) return { perf: [], recogPerf: [], avgs: [] };
    const opts = { event, method: analysis.method, exclude: smart };
    const rank = buildStepRanker(pool, opts);
    const rankRecog = buildRecognitionRanker(pool, opts);
    const avg = buildStepAverages(pool, opts);
    return {
      perf: analysis.steps.map((s) => rank(s)),
      recogPerf: analysis.steps.map((s) => rankRecog(s)),
      avgs: analysis.steps.map((s) => avg(s)),
    };
  }, [pool, event, analysis, smart]);

  const [active, setActive] = useState(null);
  const [pinned, setPinned] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);
  const wrapRef = useRef(null);
  const trackRef = useRef(null);

  // Segment widths decide how much text each one can hold.
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return undefined;
    setTrackWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setTrackWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [analysis]);

  // A tapped card stays until the next tap, here or anywhere else.
  useEffect(() => {
    if (!pinned) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setPinned(false);
        setActive(null);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [pinned]);

  // A new solve starts with no card open.
  const solveKey = smart?.Moves || "";
  useEffect(() => {
    setPinned(false);
    setActive(null);
  }, [solveKey]);

  if (!analysis?.method) return null;
  const steps = analysis.steps
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.durationMs > 0 && s.moveCount > 0);
  const total = steps.reduce((a, { s }) => a + s.durationMs, 0);
  if (!steps.length || !total) return null;

  const gaps = 2 * (steps.length - 1);
  const pxPer = Math.max(0, trackWidth - gaps) / total;

  // Where each segment's middle sits (0..1), to place the hover card.
  let acc = 0;
  const mids = steps.map(({ s }) => {
    const mid = (acc + s.durationMs / 2) / total;
    acc += s.durationMs;
    return mid;
  });

  // Each segment's middle in px, gaps included, for the leader lines.
  let accPx = 0;
  const segMids = steps.map(({ s }, k) => {
    const w = s.durationMs * pxPer;
    const mid = accPx + w / 2 + 2 * k;
    accPx += w;
    return mid;
  });

  // Outside labels, alternating above / below, each row as full as it can be.
  const labelled = steps
    .map(({ s, i }, k) => ({ s, i, mid: segMids[k] }))
    .filter(({ s }) => {
      const key = LABEL_SETTING[s.group];
      return key && settings?.[key] !== false;
    })
    .map((it) => {
      const head = headlineAvg(avgs[it.i]);
      const chipCount = (it.s.keys?.includes("cross") ? 1 : 0) + (it.s.slots?.length || 0);
      return {
        ...it,
        head,
        parts: {
          name: shortLabel(it.s),
          caseName: shortCase(it.s),
          time: fmt(it.s.durationMs),
          delta: head && head.delta != null ? formatDelta(head.delta) : "",
          chipWidth: chipCount
            ? (it.s.keys?.includes("cross") ? CHIP_W.cross : 0) +
              (it.s.slots?.length || 0) * CHIP_W.pair +
              3 * (chipCount - 1)
            : 0,
          moves: (it.s.tokens || []).map((t) => t.text).join(" "),
        },
      };
    });
  const rows = [[], []];
  labelled.forEach((it, k) => rows[k % 2].push(it));
  const laidRows = trackWidth
    ? rows.map((row) => {
        if (!row.length) return [];
        let level = 0;
        let sized = row.map((it) => ({ ...it, w: labelWidth(it.parts, 0, showMoves) }));
        while (level < LEVELS.length - 1 && !rowFits(sized, trackWidth)) {
          level += 1;
          const lv = level;
          sized = row.map((it) => ({ ...it, w: labelWidth(it.parts, lv, showMoves) }));
        }
        const lefts = spreadRow(sized, trackWidth);
        return sized.map((it, k) => ({ ...it, level, left: lefts[k] }));
      })
    : [[], []];
  const outside = new Set(labelled.map(({ i }) => i));

  const shown = active != null ? steps.find(({ i }) => i === active) : null;
  const shownMid = shown ? mids[steps.indexOf(shown)] : 0;

  const enter = (i) => {
    if (!pinned) setActive(i);
  };
  const leave = () => {
    if (!pinned) setActive(null);
  };
  const tap = (i) => {
    if (pinned && active === i) {
      setPinned(false);
      setActive(null);
    } else {
      setPinned(true);
      setActive(i);
    }
  };

  return (
    <div
      className={`solveStepBar solveStepBar--${variant}`}
      ref={wrapRef}
      onMouseLeave={() => {
        setPinned(false);
        setActive(null);
      }}
    >
      {labelled.length ? (
        <LabelRow
          row={laidRows[0]}
          side="top"
          width={trackWidth}
          active={active}
          analysis={analysis}
          colors={colors}
          perf={perf}
          showMoves={showMoves}
          onEnter={enter}
          onLeave={leave}
          onTap={tap}
        />
      ) : null}
      <div className="solveStepBar__track" ref={trackRef} role="list" aria-label={`${analysis.method} steps`}>
        {steps.map(({ s, i }) => {
          const px = s.durationMs * pxPer;
          const label = shortLabel(s);
          const sc = shortCase(s);
          // Recognition (an outline) then execution (filled), each with its
          // own time inside when it has the room for it.
          const hasRec = s.recognitionMs > 0 && i > 0;
          const recPx = hasRec ? (s.recognitionMs / s.durationMs) * px : 0;
          const exePx = px - recPx;
          const showRecTime = hasRec && recPx >= PART_TIME_MIN;
          const isOutside = outside.has(i);
          // Labelled outside: the execution time alone. Otherwise fill the
          // execution part in order: time, colours, step name, case.
          let room = exePx - 12;
          const fits = (w) => {
            if (room < w) return false;
            room -= w + 5;
            return true;
          };
          const showTime = fits(PART_TIME_MIN - 12);
          const inline = !isOutside && showTime;
          const head = headlineAvg(avgs[i]);
          const showDelta = inline && head && head.delta != null && fits(36);
          const chipCount = (s.keys?.includes("cross") ? 1 : 0) + (s.slots?.length || 0);
          const chipWidth = (s.keys?.includes("cross") ? 11 : 0) + (s.slots?.length || 0) * 20 + 3 * (chipCount - 1);
          const showChips = inline && chipCount > 0 && fits(chipWidth);
          const showLabel = inline && fits(label.length * 7);
          const showCase = showLabel && !!sc && fits(sc.length * 6.5);
          return (
            <div
              key={`${s.key}-${s.from}`}
              role="listitem"
              className={`solveStepBar__seg solveStepBar__seg--${s.group}${active === i ? " is-active" : ""}`}
              style={{ flexGrow: s.durationMs, ...stepColourStyle(perf[i]) }}
              aria-label={`${s.label}${caseText(s) ? `, ${caseText(s)}` : ""}: ${fmt(s.durationMs)} seconds${
                hasRec ? `, ${fmt(s.recognitionMs)} recognition and ${fmt(s.executionMs)} execution` : ""
              }`}
              onMouseEnter={() => enter(i)}
              onMouseLeave={leave}
              onClick={() => tap(i)}
            >
              {hasRec ? (
                <span className="solveStepBar__rec" style={{ flexGrow: s.recognitionMs }}>
                  {showRecTime ? <span className="solveStepBar__partTime">{fmt(s.recognitionMs)}</span> : null}
                </span>
              ) : null}
              <span className="solveStepBar__exe" style={{ flexGrow: Math.max(1, s.executionMs) }}>
                {showTime ? (
                  <span className="solveStepBar__label">
                    {showChips ? <StepColours step={s} analysis={analysis} colors={colors} /> : null}
                    {showLabel ? <span className="solveStepBar__name">{label}</span> : null}
                    {showCase ? <span className="solveStepBar__caseInline">{sc}</span> : null}
                    <span className="solveStepBar__time">{fmt(isOutside ? s.executionMs : s.durationMs)}</span>
                    {showDelta ? (
                      <span className={`solveStepBar__delta ${deltaClass(head.delta)}`}>{formatDelta(head.delta)}</span>
                    ) : null}
                  </span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>

      {labelled.length ? (
        <LabelRow
          row={laidRows[1]}
          side="bottom"
          width={trackWidth}
          active={active}
          analysis={analysis}
          colors={colors}
          perf={perf}
          showMoves={showMoves}
          onEnter={enter}
          onLeave={leave}
          onTap={tap}
        />
      ) : null}

      {shown ? (
        <StepCard
          step={shown.s}
          analysis={analysis}
          colors={colors}
          first={shown.i === 0}
          perf={perf[shown.i]}
          recogPerf={recogPerf[shown.i]}
          avg={avgs[shown.i]}
          mid={shownMid}
        />
      ) : null}
    </div>
  );
}

// One row of outside labels with the leader lines joining each to its segment:
// a dot on the bar's edge, a short stub straight out, then to the label (still
// straight when the label sits over its segment).
function LabelRow({ row, side, width, active, analysis, colors, perf, showMoves, onEnter, onLeave, onTap }) {
  const top = side === "top";
  const barY = top ? LEADER_GAP : 0;
  const rowY = top ? 0 : LEADER_GAP;
  const stubY = top ? LEADER_GAP - 4 : 4;
  return (
    <div className={`solveStepBar__labels solveStepBar__labels--${side}`}>
      {!top ? (
        <svg className="solveStepBar__leaders" width={width} height={LEADER_GAP} aria-hidden="true">
          {row.map((it) => (
            <Leader key={it.i} it={it} barY={barY} rowY={rowY} stubY={stubY} active={active === it.i} perf={perf[it.i]} />
          ))}
        </svg>
      ) : null}
      <div className="solveStepBar__labelRow">
        {row.map((it) => {
          const L = LEVELS[it.level];
          return (
            <div
              key={it.i}
              className={`solveStepBar__callout solveStepBar__seg--${it.s.group}${active === it.i ? " is-active" : ""}`}
              style={{ width: it.w, transform: `translateX(${it.left}px)`, ...stepColourStyle(perf[it.i]) }}
              onMouseEnter={() => onEnter(it.i)}
              onMouseLeave={onLeave}
              onClick={() => onTap(it.i)}
            >
              <span className="solveStepBar__calloutHead">
                {L.chips ? <StepColours step={it.s} analysis={analysis} colors={colors} /> : null}
                {L.name ? <span className="solveStepBar__calloutName">{it.parts.name}</span> : null}
                {L.name && L.caseName && it.parts.caseName ? (
                  <span className="solveStepBar__calloutCase">{it.parts.caseName}</span>
                ) : null}
                <span className="solveStepBar__calloutTime">{it.parts.time}</span>
                {L.delta && it.parts.delta ? (
                  <span className={`solveStepBar__delta ${deltaClass(it.head.delta)}`}>{it.parts.delta}</span>
                ) : null}
              </span>
              {showMoves && L.moves && it.parts.moves ? (
                <span className="solveStepBar__calloutMoves">{it.parts.moves}</span>
              ) : null}
            </div>
          );
        })}
      </div>
      {top ? (
        <svg className="solveStepBar__leaders" width={width} height={LEADER_GAP} aria-hidden="true">
          {row.map((it) => (
            <Leader key={it.i} it={it} barY={barY} rowY={rowY} stubY={stubY} active={active === it.i} perf={perf[it.i]} />
          ))}
        </svg>
      ) : null}
    </div>
  );
}

function Leader({ it, barY, rowY, stubY, active, perf }) {
  const x = Math.max(it.left + 8, Math.min(it.mid, it.left + it.w - 8));
  return (
    <g
      className={`solveStepBar__leader solveStepBar__seg--${it.s.group}${active ? " is-active" : ""}`}
      style={stepColourStyle(perf)}
    >
      <path d={`M ${it.mid} ${barY} L ${it.mid} ${stubY} L ${x} ${rowY}`} />
      <circle cx={it.mid} cy={barY} r="2.5" />
    </g>
  );
}

function AvgRow({ label, data }) {
  if (!data || data.mean == null) return null;
  return (
    <div className="solveStepBar__avg">
      <span className="solveStepBar__avgLabel">{label}</span>
      <span>
        <b>{fmt(data.mean)}</b> <small>({data.n})</small>
      </span>
      <span className={`solveStepBar__delta ${deltaClass(data.delta)}`}>{formatDelta(data.delta)}</span>
    </div>
  );
}

function StepCard({ step, analysis, colors, first, perf, recogPerf, avg, mid }) {
  const caseName = caseText(step);
  const stepCompare = compareText(perf, "Step");
  const recCompare = !first && step.recognitionMs > 0 ? compareText(recogPerf, "Recog") : null;
  const moves = (step.tokens || []).map((t) => t.text).join(" ");
  // Keep the card inside the bar: anchor it left/right near the ends.
  const align = mid < 0.25 ? "start" : mid > 0.75 ? "end" : "mid";
  return (
    <div
      className={`solveStepBar__card solveStepBar__card--${align}`}
      style={{ "--card-x": `${(mid * 100).toFixed(2)}%` }}
      role="tooltip"
    >
      <div className="solveStepBar__cardHead">
        <span className={`solveStepBar__dot solveStepBar__seg--${step.group}`} style={stepColourStyle(perf)} />
        <span className="solveStepBar__cardTitle">{step.label}</span>
        <StepColours step={step} analysis={analysis} colors={colors} />
        {caseName ? <span className="solveStepBar__case">{caseName}</span> : null}
        <span className="solveStepBar__cardTime" title="Recognition + execution">
          {fmt(step.durationMs)}
        </span>
      </div>
      {/* The total on the bar, split the way the segment is drawn: the
          outlined pause before the first move, then first move to last. */}
      <div className="solveStepBar__split">
        {first ? (
          <span className="solveStepBar__splitPart">
            <span className="solveStepBar__splitKey solveStepBar__splitKey--exe" />
            exec <b>{fmt(step.executionMs)}</b>
            <small>timed from the first move</small>
          </span>
        ) : (
          <>
            <span className="solveStepBar__splitPart">
              <span className="solveStepBar__splitKey solveStepBar__splitKey--rec" />
              recog <b>{fmt(step.recognitionMs)}</b>
            </span>
            <span className="solveStepBar__splitOp">+</span>
            <span className="solveStepBar__splitPart">
              <span className="solveStepBar__splitKey solveStepBar__splitKey--exe" />
              exec <b>{fmt(step.executionMs)}</b>
            </span>
          </>
        )}
      </div>
      <div className="solveStepBar__cardRow">
        <span>
          <b>{step.stm}</b> moves
        </span>
        {Number.isFinite(step.tps) ? (
          <span>
            <b>{step.tps.toFixed(1)}</b> tps
          </span>
        ) : null}
      </div>
      {moves ? <div className="solveStepBar__moves">{moves}</div> : null}
      {avg?.step?.mean != null || avg?.case?.mean != null || avg?.alg?.mean != null ? (
        <div className="solveStepBar__avgs">
          <AvgRow label={`Your ${step.label} avg`} data={avg.step} />
          {avg.case ? <AvgRow label={`${avg.case.name} avg`} data={avg.case} /> : null}
          {avg.alg ? <AvgRow label={`This alg (1 of ${avg.alg.variants}) avg`} data={avg.alg} /> : null}
        </div>
      ) : null}
      {stepCompare || recCompare ? (
        <div className="solveStepBar__cardRow solveStepBar__cardRow--cmp">
          {stepCompare ? (
            <span style={perf?.rank01 != null ? { color: rankColour(perf.rank01) } : undefined}>{stepCompare}</span>
          ) : null}
          {recCompare ? (
            <span style={recogPerf?.rank01 != null ? { color: rankColour(recogPerf.rank01) } : undefined}>
              {recCompare}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
