import React, { useLayoutEffect, useRef } from "react";

const SIDE_MARGIN_PX = 16;
const TIMER_MARGIN_PX = 24;
// Between the name tag and the column under it.
const NAME_TAG_GAP_PX = 28;
// Natural width of the horizontal averages table (its max-width in AveragesDisplay.css).
const AVERAGES_FULL_WIDTH_PX = 780;
// Column size at which the vertical averages use their base font sizes.
const VERTICAL_AVERAGES_BASE_HEIGHT_PX = 400;
const VERTICAL_AVERAGES_BASE_SCREEN_PX = 1240;
// At the far left: a little smaller, so the timer keeps (nearly) its full size.
const VERTICAL_AVERAGES_FAR_LEFT_SCREEN_PX = 1380;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Absolutely positioned column left of the home timer (inside .home-timer-row). It spans
// from below the scramble (just the name tag when farLeft) to the bottom of the home screen, or to the top of the time list
// when that is below (--home-side-top / --home-side-bottom). On the home screen it sets:
// - --home-side-timer-width: room for the centered timer digits beside the column;
// - --home-side-text-scale ("averages"): font scale of the vertical averages;
// - --home-side-avg-max-width / --home-side-avg-scale ("timelist"): keeps the centered
//   averages below from reaching under the column.
export default function HomeTimerSide({ mode, farLeft = false, children }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const side = ref.current;
    const row = side?.parentElement;
    const screen = row?.parentElement;
    if (!side || !row || !screen) return undefined;

    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rowRect = row.getBoundingClientRect();
        const screenRect = screen.getBoundingClientRect();
        // At the far left the column is clear of the scramble; only the name tag is above.
        const aboveBottoms = [
          farLeft ? null : ".scramble-select-container .scramble-text",
          ".left-slot-auth",
        ]
          .filter(Boolean)
          .map((selector) => screen.querySelector(selector)?.getBoundingClientRect().bottom)
          .filter((value) => Number.isFinite(value));

        const topLimit = aboveBottoms.length
          ? Math.max(...aboveBottoms) + (farLeft ? NAME_TAG_GAP_PX : SIDE_MARGIN_PX)
          : rowRect.top;
        const listBelow = screen.querySelector(".home-bottom-stack > .time-list-container");
        const bottomLimit =
          Math.min(
            screenRect.bottom,
            listBelow ? listBelow.getBoundingClientRect().top : Infinity
          ) - SIDE_MARGIN_PX;

        side.style.setProperty("--home-side-top", `${Math.round(topLimit - rowRect.top)}px`);
        side.style.setProperty(
          "--home-side-bottom",
          `${Math.round(rowRect.bottom - bottomLimit)}px`
        );

        if (mode === "averages") {
          const textScale = clamp(
            Math.min(
              (bottomLimit - topLimit) / VERTICAL_AVERAGES_BASE_HEIGHT_PX,
              screenRect.width /
                (farLeft ? VERTICAL_AVERAGES_FAR_LEFT_SCREEN_PX : VERTICAL_AVERAGES_BASE_SCREEN_PX)
            ),
            0.65,
            1.5
          );
          screen.style.setProperty("--home-side-text-scale", textScale.toFixed(2));
        }

        // Read after the scale above, which changes the column's width.
        const sideRight = side.getBoundingClientRect().right;
        const centerX = screenRect.left + screenRect.width / 2;
        const timerWidth = Math.max(0, 2 * (centerX - sideRight - TIMER_MARGIN_PX));
        screen.style.setProperty("--home-side-timer-width", `${Math.round(timerWidth)}px`);

        if (mode === "timelist") {
          const averagesMaxWidth = Math.max(0, 2 * (centerX - sideRight - SIDE_MARGIN_PX));
          const baseScale =
            parseFloat(getComputedStyle(screen).getPropertyValue("--home-averages-scale")) || 1;
          screen.style.setProperty("--home-side-avg-max-width", `${Math.round(averagesMaxWidth)}px`);
          screen.style.setProperty(
            "--home-side-avg-scale",
            String(baseScale * Math.min(1, averagesMaxWidth / AVERAGES_FULL_WIDTH_PX))
          );
        }
      });
    };

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    [
      screen,
      side,
      row,
      screen.querySelector(".scramble-select-container"),
      screen.querySelector(".home-bottom-stack"),
      screen.querySelector(".home-bottom-stack > .time-list-container"),
    ].forEach((el) => el && observer?.observe(el));
    window.addEventListener("resize", update);
    update();

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", update);
      [
        "--home-side-avg-max-width",
        "--home-side-avg-scale",
        "--home-side-text-scale",
        "--home-side-timer-width",
      ].forEach((name) => screen.style.removeProperty(name));
    };
  }, [mode, farLeft]);

  return (
    <div ref={ref} className={`home-timer-side home-timer-side--${mode}`}>
      {children}
    </div>
  );
}
