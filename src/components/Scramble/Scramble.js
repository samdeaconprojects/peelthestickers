import React, { useLayoutEffect, useMemo, useRef } from "react";
import "./Scramble.css";
import { useSettings } from "../../contexts/SettingsContext";
import { nextFixDisplay } from "../../smart/scrambleGuide";

import ForwardSVG from "../../assets/ForwardSVG.svg";
import BackwardSVG from "../../assets/BackwardSVG.svg";

function normalizeNavigationArrowStyle(style) {
  return String(style || "").trim().toLowerCase() === "classic"
    ? "classic"
    : "scramble";
}

function stepsInToken(tok) {
  const t = String(tok || "").trim();
  if (!t) return 0;
  return t.endsWith("2") ? 2 : 1;
}

function getScrambleControlLayout(currentEvent, isMusicPlayer) {
  switch (currentEvent) {
    case "444":
      return {
        prevShiftX: "10px",
        nextShiftX: "-10px",
        addButtonOffset: isMusicPlayer ? "72px" : "78px",
      };
    case "555":
      return {
        prevShiftX: "12px",
        nextShiftX: "-12px",
        addButtonOffset: isMusicPlayer ? "68px" : "74px",
      };
    case "666":
      return {
        prevShiftX: "14px",
        nextShiftX: "-14px",
        addButtonOffset: isMusicPlayer ? "64px" : "70px",
      };
    case "777":
      return {
        prevShiftX: "16px",
        nextShiftX: "-16px",
        addButtonOffset: isMusicPlayer ? "60px" : "66px",
      };
    default:
      return {
        prevShiftX: "0px",
        nextShiftX: "0px",
        addButtonOffset: "88px",
      };
  }
}

function Scramble({
  onScrambleClick,
  onForwardScramble,
  onBackwardScramble,
  onAddSolveClick,
  scramble,
  currentEvent,
  isMusicPlayer,
  scrambleProgress = 0, // ✅ now treated as STEP progress
  scrambleFix = [], // smart cube off track: moves that get back on the scramble
  copyFeedback = "idle",
}) {
  const { settings } = useSettings();
  const navigationArrowStyle = normalizeNavigationArrowStyle(
    settings?.navigationArrowStyle
  );
  const isSingleLineEvent = currentEvent === "SKEWB" || currentEvent === "PYRAMINX";
  const controlLayout = useMemo(
    () => getScrambleControlLayout(currentEvent, isMusicPlayer),
    [currentEvent, isMusicPlayer]
  );
  let fontSize, maxWidth;

  switch (currentEvent) {
    case "222":
      fontSize = 20;
      maxWidth = 100;
      break;
    case "333":
    case "333OH":
    case "333BLD":
      fontSize = 20;
      maxWidth = 80;
      break;
    case "444":
      fontSize = isMusicPlayer ? 16 : 20;
      maxWidth = 80;
      break;
    case "555":
      fontSize = isMusicPlayer ? 15 : 16;
      maxWidth = 70;
      break;
    case "666":
      fontSize = isMusicPlayer ? 12 : 14;
      maxWidth = 70;
      break;
    case "777":
      fontSize = isMusicPlayer ? 11 : 13;
      maxWidth = 70;
      break;
    case "MEGAMINX":
      fontSize = isMusicPlayer ? 12 : 15;
      maxWidth = 90;
      break;
    case "SKEWB":
    case "PYRAMINX":
      fontSize = 20;
      maxWidth = 100;
      break;
    default:
      fontSize = 20;
      maxWidth = 80;
  }

  // Fix moves stay up (done ones crossed out) until the cube is back on track.
  const fixDisplayRef = useRef(null);
  const fixDisplay = useMemo(() => {
    fixDisplayRef.current = nextFixDisplay(fixDisplayRef.current, scrambleFix);
    return fixDisplayRef.current;
  }, [scrambleFix]);

  const tokens = useMemo(() => {
    const text = String(scramble || "").trim();
    if (!text) return [];

    if (currentEvent === "SQ1") {
      return text.match(/\([^)]*\)|\//g) || [];
    }

    return text.split(/\s+/).filter(Boolean);
  }, [scramble, currentEvent]);

  // Megaminx lines (one per U move) never wrap: shrink the font until the
  // widest line fits the space the scramble box is given.
  const isMegaminx = currentEvent === "MEGAMINX";
  const textRef = useRef(null);
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return undefined;
    // Player bar: the times sit right under the scramble, so a long one (5x5
    // and up, or any big cube in a narrow window) shrinks to end above them.
    const column = isMusicPlayer ? el.closest(".playerbar-center") : null;
    const times = column?.querySelector(".playerbar-timelist");
    if (!isMegaminx) {
      el.style.removeProperty("--scramble-fit");
      if (!times) return undefined;
      const fitHeight = () => {
        let scale = 1;
        for (let pass = 0; pass < 10; pass++) {
          el.style.setProperty("--scramble-fit", String(scale));
          const text = el.getBoundingClientRect();
          const room = times.getBoundingClientRect().top - text.top;
          if (text.height <= room + 1 || room <= 0 || scale <= 0.4) return;
          // Smaller text also takes fewer lines, so step down gently.
          scale = Math.max(0.4, scale * Math.max(0.85, Math.sqrt(room / text.height)) * 0.99);
        }
      };
      fitHeight();
      const sizes = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fitHeight) : null;
      sizes?.observe(column);
      sizes?.observe(times);
      document.fonts?.ready?.then(fitHeight).catch(() => {});
      return () => sizes?.disconnect();
    }
    // The room is the click box around the text (it shrinks to fit between
    // the arrows); the text itself sizes to its longest line.
    const roomFor = (node) => {
      const box = node.parentElement;
      if (!box) return node.clientWidth;
      const cs = window.getComputedStyle(box);
      const own = window.getComputedStyle(node);
      return (
        box.clientWidth -
        (parseFloat(cs.paddingLeft) || 0) -
        (parseFloat(cs.paddingRight) || 0) -
        (parseFloat(own.marginLeft) || 0) -
        (parseFloat(own.marginRight) || 0)
      );
    };
    // Shrinking the text can shrink the box around it too, so measure and
    // shrink again until no line overflows.
    const shrinkFrom = (startScale) => {
      let scale = startScale;
      for (let pass = 0; pass < 6; pass++) {
        el.style.setProperty("--scramble-fit", String(scale));
        const natural = el.scrollWidth;
        const room = roomFor(el);
        const box = times ? el.getBoundingClientRect() : null;
        const roomDown = box ? times.getBoundingClientRect().top - box.top : 0;
        const tooTall = roomDown > 0 && box.height > roomDown + 1;
        if ((natural <= room + 1 && !tooTall) || natural <= 0) return;
        const ratio = Math.min(room / natural, tooTall ? roomDown / box.height : 1);
        scale = Math.max(0.4, scale * ratio * 0.99);
      }
    };
    // full refit (room may have grown): start again from full size
    const fit = () => shrinkFrom(1);
    // the box got squeezed after fitting: only shrink further
    const recheck = () => {
      if (el.scrollWidth > roomFor(el) + 1) {
        const current = parseFloat(el.style.getPropertyValue("--scramble-fit")) || 1;
        shrinkFrom(current);
      }
    };
    fit();
    const container = el.closest(".scramble-container")?.parentElement;
    const hasRO = typeof ResizeObserver !== "undefined";
    const outer = hasRO ? new ResizeObserver(fit) : null;
    const inner = hasRO ? new ResizeObserver(recheck) : null;
    if (outer && container) outer.observe(container);
    if (inner) {
      inner.observe(el);
      if (el.parentElement) inner.observe(el.parentElement);
    }
    window.addEventListener("resize", fit);
    document.fonts?.ready?.then(fit).catch(() => {});
    return () => {
      outer?.disconnect();
      inner?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [isMegaminx, isMusicPlayer, currentEvent, scramble, scrambleProgress, scrambleFix]);

  return (
    <div
      className={`scramble-container${isMegaminx ? " scramble-container--megaminx" : ""}`}
      style={{
        "--scramble-prev-shift-x": controlLayout.prevShiftX,
        "--scramble-next-shift-x": controlLayout.nextShiftX,
        "--scramble-add-offset": controlLayout.addButtonOffset,
      }}
    >
      <div
        className={`scramble-copy-indicator scramble-copy-indicator--top ${
          copyFeedback !== "idle" ? "scramble-copy-indicator--visible" : ""
        }`}
        aria-live="polite"
      >
        {copyFeedback === "copied"
          ? "Copied"
          : copyFeedback === "error"
            ? "Copy failed"
            : copyFeedback === "empty"
              ? "No scramble"
              : ""}
      </div>

      <button
        type="button"
        className="scramble-nav-btn scramble-prev-button"
        onClick={onBackwardScramble}
        aria-label="Previous scramble"
      >
        {navigationArrowStyle === "classic" ? (
          <span className="scramble-nav-glyph" aria-hidden="true">
            ◀
          </span>
        ) : (
          <img src={BackwardSVG} alt="" className="scramble-nav-icon" />
        )}
      </button>

      <div className="scramble-content">
        <button
          type="button"
          className="scramble-click-target"
          onClick={() => onScrambleClick(scramble)}
          aria-label="Copy scramble"
          title="Copy scramble"
        >
          <div
            ref={textRef}
            className={`scramble-text ${isSingleLineEvent ? "scramble-text--single-line" : ""}${
              isMegaminx ? " scramble-text--megaminx" : ""
            }`}
            style={{
              fontSize: `calc(${fontSize}pt * var(--home-scramble-scale, 1) * var(--scramble-fit, 1))`,
              // megaminx: bounded by the scramble box instead (see the fit above)
              maxWidth: isMegaminx
                ? "none"
                : `max(${maxWidth}%, var(--home-scramble-max-width, 0%))`,
            }}
          >
            {tokens.length ? (
              (() => {
                // mark tokens done by consuming steps from scrambleProgress
                let remaining = Math.max(0, Number(scrambleProgress || 0));
                const fix = fixDisplay.moves;
                let fixShown = false;
                const fixGroup = (key) => (
                  <span
                    key={key}
                    className="scramble-fix"
                    title="Off the scramble: do these moves to get back on track"
                  >
                    {fix.map((m, k) => (
                      <span
                        key={k}
                        className={`scramble-fix__move${
                          k < fixDisplay.done ? " scramble-fix__move--done" : ""
                        }`}
                      >
                        {m}
                      </span>
                    ))}
                  </span>
                );

                const out = tokens.map((t, i) => {
                  const need = stepsInToken(t);
                  const done = remaining >= need;
                  remaining -= need;
                  // The fix goes where the user is: before the first token
                  // not yet finished.
                  const showFixHere = fix.length && !fixShown && !done;
                  if (showFixHere) fixShown = true;
                  // Megaminx: each U / U' ends a scramble line.
                  const lineBreakAfter =
                    isMegaminx &&
                    /^U'?$/.test(t) &&
                    i < tokens.length - 1;

                  const tokenEl = (
                    <span
                      key={`${t}-${i}`}
                      style={{
                        opacity: done ? 0.35 : 1,
                        textDecoration: done ? "line-through" : "none",
                        transition: "opacity 120ms linear",
                        marginRight: i === tokens.length - 1 || lineBreakAfter ? 0 : 8,
                        whiteSpace: "nowrap",
                        display: "inline-block",
                      }}
                    >
                      {t}
                    </span>
                  );
                  const parts = showFixHere ? [fixGroup(`fix-${i}`), tokenEl] : [tokenEl];
                  return { parts, lineBreakAfter };
                });
                const tail = fix.length && !fixShown ? [fixGroup("fix-end")] : [];

                if (!isMegaminx) {
                  return [...out.flatMap((o) => o.parts), ...tail];
                }
                const lines = [[]];
                out.forEach(({ parts, lineBreakAfter }) => {
                  lines[lines.length - 1].push(...parts);
                  if (lineBreakAfter) lines.push([]);
                });
                lines[lines.length - 1].push(...tail);
                return lines.map((line, n) => (
                  <div key={`line-${n}`} className="scramble-line">
                    {line}
                  </div>
                ));
              })()
            ) : (
              scramble
            )}
          </div>
        </button>

        {typeof onAddSolveClick === "function" ? (
          <button
            type="button"
            className="scramble-add-btn"
            aria-label="Add solve manually"
            title="Add Solve"
            data-tooltip="Add Solve"
            onClick={onAddSolveClick}
          >
            +
          </button>
        ) : null}
      </div>

      <button
        type="button"
        className="scramble-nav-btn scramble-next-button"
        onClick={onForwardScramble}
        aria-label="Next scramble"
      >
        {navigationArrowStyle === "classic" ? (
          <span className="scramble-nav-glyph" aria-hidden="true">
            ▶
          </span>
        ) : (
          <img src={ForwardSVG} alt="" className="scramble-nav-icon" />
        )}
      </button>
    </div>
  );
}

export default Scramble;
