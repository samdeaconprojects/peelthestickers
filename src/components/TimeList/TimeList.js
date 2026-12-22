import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from "react";
import "./TimeList.css";
import "./TimeItem.css";
import Detail from "../Detail/Detail";
import { useSettings } from "../../contexts/SettingsContext";
import { formatTime, calculateAverage, getOveralls, getExtremeIndexes } from "./TimeUtils";

import useSolveSelection from "../../hooks/useSolveSelection";
import { useIsMobileLayout } from "../../hooks/useMediaQuery";
import useBulkSolveActions from "../../hooks/useBulkSolveActions";
import BulkSolveControls from "../SolveBulk/BulkSolveControls";
import { normalizeEventCode } from "../SolveBulk/solveBulkUtils";
import ForwardSVG from "../../assets/ForwardSVG.svg";
import BackwardSVG from "../../assets/BackwardSVG.svg";

function normalizeNavigationArrowStyle(style) {
  return String(style || "").trim().toLowerCase() === "classic"
    ? "classic"
    : "scramble";
}

function NavigationArrow({ direction, style }) {
  const resolvedStyle = normalizeNavigationArrowStyle(style);
  const isClassic = resolvedStyle === "classic";

  if (isClassic) {
    const glyphMap = {
      left: "◀",
      right: "▶",
      up: "▲",
      down: "▼",
    };

    return (
      <span className="timelist-nav-glyph" aria-hidden="true">
        {glyphMap[direction] || "▶"}
      </span>
    );
  }

  const isBackward = direction === "left" || direction === "up";
  const rotateClass =
    direction === "up"
      ? "timelist-nav-icon--up"
      : direction === "down"
      ? "timelist-nav-icon--down"
      : direction === "left"
      ? "timelist-nav-icon--left"
      : "timelist-nav-icon--right";

  return (
    <img
      src={isBackward ? BackwardSVG : ForwardSVG}
      alt=""
      className={`timelist-nav-icon ${rotateClass}`}
    />
  );
}

function clamp01(x) {
  if (!isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function hslColor(h, s = 100, l = 50) {
  return `hsl(${h}, ${s}%, ${l}%)`;
}

function hueGreenToRed(t01) {
  const t = clamp01(t01);
  return 120 * (1 - t);
}

function buildRank01Map(items) {
  const valid = items
    .filter((it) => typeof it.time === "number" && isFinite(it.time))
    .map((it) => ({ key: it.key, time: it.time }));

  const n = valid.length;
  const out = {};
  if (n <= 1) {
    valid.forEach((v) => {
      out[v.key] = 0;
    });
    return out;
  }

  valid.sort((a, b) => a.time - b.time);

  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && valid[j + 1].time === valid[i].time) j++;

    const avgRank = (i + j) / 2;
    const rank01 = avgRank / (n - 1);

    for (let k = i; k <= j; k++) out[valid[k].key] = rank01;
    i = j + 1;
  }

  return out;
}

// Lets tight fixed-width cells (player bar) shrink minute-length times to fit.
function timeLengthClass(text) {
  const len = String(text ?? "").length;
  if (len >= 8) return "time-len-xl";
  if (len >= 7) return "time-len-lg";
  return "";
}

function hasRealSolveRef(solve) {
  const ref = solve?.solveRef;
  return typeof ref === "string" && ref.startsWith("SOLVE#");
}

function hasMutableSolveRef(solve) {
  const ref = solve?.solveRef;
  return typeof ref === "string" && (ref.startsWith("SOLVE#") || ref.startsWith("LOCAL#"));
}

function isOfflinePendingSolve(solve) {
  return !!(solve?.offlinePending || solve?.tags?.OfflinePending);
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function getPenalty(solve) {
  return String(solve?.penalty ?? solve?.Penalty ?? "").trim().toUpperCase();
}

function getComparableSolveTime(solve) {
  if (!solve) return null;

  const penalty = getPenalty(solve);
  if (penalty === "DNF") return Number.MAX_SAFE_INTEGER;

  const explicitFinal = Number(solve?.finalTimeMs ?? solve?.FinalTimeMs);
  if (Number.isFinite(explicitFinal) && explicitFinal >= 0) {
    return explicitFinal;
  }

  const base = Number(
    solve?.rawTimeMs ??
      solve?.RawTimeMs ??
      solve?.rawTime ??
      solve?.originalTime ??
      solve?.time
  );
  if (!Number.isFinite(base) || base < 0) return null;

  return penalty === "+2" ? base + 2000 : base;
}

function getSharedRowStatus(row = {}, currentIndex) {
  const idx = Number(row?.index);
  if (!Number.isFinite(idx)) return "pending";
  if (idx < currentIndex) return "done";
  if (idx === currentIndex) return "current";
  return "upcoming";
}

function findSharedCurrentIndex(rows = []) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    if (!row.complete) return i;
  }
  return rows.length ? -1 : 0;
}

function buildSharedMirrorRows(rows = [], colsPerRow = 12) {
  const out = [];
  for (let i = 0; i < rows.length; i += colsPerRow) {
    out.push(rows.slice(i, i + colsPerRow));
  }
  return out;
}

const DEFAULT_HORIZONTAL_AUTO_COLS_BREAKPOINT_PX = 1250;
const DEFAULT_NON_ROLLING_AUTO_COLS_BREAKPOINT_PX = 1100;
const DEFAULT_COMPACT_HORIZONTAL_LARGE_MIN_WIDTH_PX = 0;

const VERTICAL_PAGE_SIZE = 12;
// Scrolling vertical list: rows rendered at first, and added each time the older end nears.
const VERTICAL_SCROLL_BATCH = 60;
const VERTICAL_SCROLL_LOAD_PX = 400;
// Player bar row geometry (PlayerBar.css): 54px cells + 6px gap, a 66px ao12 end
// cell, and the paging arrows sitting 32px outside each end of the row.
const PLAYER_BAR_CELL_STEP_PX = 60;
const PLAYER_BAR_END_CELL_PX = 66;
const PLAYER_BAR_ARROWS_PX = 64;
const PLAYER_BAR_MIN_COLS = 3;
const MIN_VERTICAL_ROW_GAP_PX = 4;
const MIN_VERTICAL_ROW_SCALE = 0.6;

function TimeList({
  user,
  applyPenalty,
  solves = [],
  sessionBestSingleMs,
  sessionWorstSingleMs,
  deleteTime,
  rowsToShow = 3,
  inPlayerBar,
  addPost,
  saveToProfile,
  setSessions,
  sessionsList = [],
  currentEvent,
  currentSession,
  eventKey,
  practiceMode,
  tagConfig,
  cubeModelOptions = [],
  discoveredTagOptions = {},
  tagColors = {},
  onTagColorsChange = null,
  onAverageClick,
  onLoadMore,
  canLoadMore = true,
  isLoadingMore = false,
  totalSolveCount,
  horizontalAutoColsBreakpointPx = DEFAULT_HORIZONTAL_AUTO_COLS_BREAKPOINT_PX,
  nonRollingAutoColsBreakpointPx = DEFAULT_NON_ROLLING_AUTO_COLS_BREAKPOINT_PX,
  compactHorizontalLargeMinWidthPx = DEFAULT_COMPACT_HORIZONTAL_LARGE_MIN_WIDTH_PX,

  sharedAverageMeta = null,
  onRefreshSharedAverage,
  onLeaveSharedSession,
  sharedAverageRefreshMs = 10000,
  // "vertical" renders a single newest-first column (used beside the home timer).
  layout = "default",
}) {
  const { settings } = useSettings();

  const solvesSafe = useMemo(() => {
    return Array.isArray(solves)
      ? solves.map((solve) => {
          const comparableTime = getComparableSolveTime(solve);
          return comparableTime == null ? solve : { ...solve, time: comparableTime };
        })
      : [];
  }, [solves]);

  // Only the solve where an offline run *starts* gets marked - a single
  // small marker rather than badging every offline solve, so the list's
  // look is otherwise untouched.
  const offlineRunStartRefs = useMemo(() => {
    const refs = new Set();
    let prevWasOffline = false;
    for (const solve of solvesSafe) {
      const isOffline = isOfflinePendingSolve(solve);
      if (isOffline && !prevWasOffline && solve?.solveRef) {
        refs.add(solve.solveRef);
      }
      prevWasOffline = isOffline;
    }
    return refs;
  }, [solvesSafe]);

  const isVertical = !inPlayerBar && layout === "vertical";
  const isHorizontal = inPlayerBar || isVertical ? false : settings.horizontalTimeList;
  const horizontalScrollEnabled = !!settings.horizontalTimeListScroll;
  const navigationArrowStyle = normalizeNavigationArrowStyle(
    settings?.navigationArrowStyle
  );

  const timeColorModeRaw = settings?.timeColorMode || "binary";
  const timeColorMode = timeColorModeRaw === "spectrum" ? "bucket" : timeColorModeRaw;

  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  // Phones only ever fit 5 solves per row, whatever the column setting says.
  const isMobileLayout = useIsMobileLayout();
  const forceFiveCols = isMobileLayout && !inPlayerBar;
  const [selectedSolve, setSelectedSolve] = useState(null);
  const [selectedSolveIndex, setSelectedSolveIndex] = useState(null);
  const [selectedSolveList, setSelectedSolveList] = useState(null);
  const [currentPage, setCurrentPage] = useState(0);
  const [horizontalPage, setHorizontalPage] = useState(0);
  const [verticalPage, setVerticalPage] = useState(0);

  const verticalScrollEnabled = isVertical && settings?.verticalTimeListScroll !== false;
  const verticalNewestFirst = settings?.verticalTimeListOrder !== "newest-last";
  const [verticalScrollCount, setVerticalScrollCount] = useState(VERTICAL_SCROLL_BATCH);
  const verticalScrollRef = useRef(null);
  // Distance from the bottom, kept across renders when the newest solve is at the bottom
  // (older rows are then added above the ones on screen).
  const verticalFromBottomRef = useRef(0);

  // Paged vertical mode shows VERTICAL_PAGE_SIZE rows and fills its container's height:
  // spare height goes into the row gap; if the rows don't fit, they shrink (row scale).
  const verticalListRef = useRef(null);
  const [verticalFit, setVerticalFit] = useState({ gap: MIN_VERTICAL_ROW_GAP_PX, scale: 1 });
  const hasSolves = solvesSafe.length > 0;

  useLayoutEffect(() => {
    const el = verticalListRef.current;
    if (!isVertical || verticalScrollEnabled || !el) return undefined;

    const measure = () => {
      const firstRow = el.querySelector("tbody tr");
      const rowHeight = firstRow?.offsetHeight || 0;
      if (!rowHeight) return;

      const navHeight = [...el.querySelectorAll(".vertical-nav-btn")].reduce(
        (sum, button) => sum + button.offsetHeight,
        0
      );
      const flexGap = parseFloat(getComputedStyle(el).rowGap) || 0;
      const headHeight = el.querySelector("thead")?.offsetHeight || 0;
      const available = el.clientHeight - navHeight - headHeight - flexGap * 2;
      if (available <= 0) return;

      const gapCount = VERTICAL_PAGE_SIZE - 1;
      const rowsSpace = available - gapCount * MIN_VERTICAL_ROW_GAP_PX;

      setVerticalFit((prev) => {
        // Row height tracks the scale, so re-scale toward the height that fits (never above 1).
        const targetScale = Math.min(
          1,
          Math.max(MIN_VERTICAL_ROW_SCALE, (prev.scale * rowsSpace) / (VERTICAL_PAGE_SIZE * rowHeight))
        );
        if (Math.abs(targetScale - prev.scale) > 0.02) {
          return { gap: MIN_VERTICAL_ROW_GAP_PX, scale: targetScale };
        }

        const gap = Math.max(
          MIN_VERTICAL_ROW_GAP_PX,
          (available - VERTICAL_PAGE_SIZE * rowHeight) / gapCount
        );
        return Math.abs(prev.gap - gap) < 0.5 ? prev : { ...prev, gap };
      });
    };

    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    // verticalFit.scale: re-measure after a re-scale, since the row height changed.
  }, [isVertical, verticalScrollEnabled, hasSolves, verticalFit.scale]);

  // Another event or session starts back at its newest solve.
  useLayoutEffect(() => {
    setVerticalPage(0);
    setVerticalScrollCount(VERTICAL_SCROLL_BATCH);
    verticalFromBottomRef.current = 0;
    if (verticalScrollRef.current) verticalScrollRef.current.scrollTop = 0;
  }, [eventKey, currentSession, verticalNewestFirst, verticalScrollEnabled]);

  useLayoutEffect(() => {
    const el = verticalScrollRef.current;
    if (!verticalScrollEnabled || verticalNewestFirst || !el) return undefined;

    const restore = () => {
      el.scrollTop = el.scrollHeight - el.clientHeight - verticalFromBottomRef.current;
    };
    restore();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(restore);
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    verticalScrollEnabled,
    verticalNewestFirst,
    verticalScrollCount,
    solvesSafe.length,
    eventKey,
    currentSession,
  ]);

  const onVerticalScroll = (e) => {
    const el = e.currentTarget;
    const fromBottom = el.scrollHeight - el.clientHeight - el.scrollTop;
    verticalFromBottomRef.current = fromBottom <= 4 ? 0 : fromBottom;

    const toOlderEnd = verticalNewestFirst ? fromBottom : el.scrollTop;
    if (toOlderEnd < VERTICAL_SCROLL_LOAD_PX && verticalScrollCount < solvesSafe.length) {
      setVerticalScrollCount((count) => count + VERTICAL_SCROLL_BATCH);
    }
  };

  const selection = useSolveSelection();

  const bulkActions = useBulkSolveActions({
    user,
    solves: solvesSafe,
    selectedIndices: selection.selectedIndices,
    clearSelection: selection.clearSelection,
    deleteTime,
    addPost,
    setSessions,
    sessionsList,
    currentEvent,
    currentSession,
    eventKey,
    practiceMode,
  });

  const horizontalScrollRef = useRef(null);
  const pendingPrependRef = useRef(false);
  const prevLenRef = useRef(solvesSafe.length);
  const prevScrollLeftRef = useRef(0);
  const isNearRightRef = useRef(true);

  const COL_W = 70;
  const COL_GAP = 4;
  const COL_STEP = COL_W + COL_GAP;

  const horizontalColsSetting = String(settings?.horizontalTimeListCols || "auto").toLowerCase();
  const horizontalCount =
    forceFiveCols
      ? 5
      : horizontalColsSetting === "12"
      ? 12
      : horizontalColsSetting === "5"
      ? 5
      : windowWidth > horizontalAutoColsBreakpointPx
      ? 12
      : 5;

  const nonRollingColsSetting = String(
    settings?.nonRollingTimeListCols || "auto"
  ).toLowerCase();
  const nonRollingColsPerRow =
    forceFiveCols
      ? 5
      : nonRollingColsSetting === "12"
      ? 12
      : nonRollingColsSetting === "5"
      ? 5
      : windowWidth > nonRollingAutoColsBreakpointPx
      ? 12
      : 5;

  // Player bar: the row is fixed-width cells (PlayerBar.css), so show only as many
  // solves as fit the middle column instead of spilling over the timer and tags.
  const timeListContainerRef = useRef(null);
  const [playerBarFitCols, setPlayerBarFitCols] = useState(12);
  useLayoutEffect(() => {
    const host = timeListContainerRef.current?.parentElement;
    if (!inPlayerBar || !host) return undefined;

    const measure = () => {
      const width = host.clientWidth;
      if (!width) return;
      const fit = Math.floor(
        (width - PLAYER_BAR_END_CELL_PX - PLAYER_BAR_ARROWS_PX) / PLAYER_BAR_CELL_STEP_PX
      );
      const next = Math.max(PLAYER_BAR_MIN_COLS, Math.min(12, fit));
      setPlayerBarFitCols((prev) => (prev === next ? prev : next));
    };

    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [inPlayerBar, hasSolves]);
  const resolvedNonRollingColsPerRow = inPlayerBar
    ? Math.min(nonRollingColsPerRow, playerBarFitCols)
    : nonRollingColsPerRow;

  const nonRollingMaxRowsSetting = Number(settings?.nonRollingTimeListMaxRows);
  const nonRollingRowsToDisplay =
    nonRollingMaxRowsSetting === 1 ||
    nonRollingMaxRowsSetting === 2 ||
    nonRollingMaxRowsSetting === 3
      ? nonRollingMaxRowsSetting
      : rowsToShow;

  const horizontalMaxWidthPx = useMemo(() => {
    const cols = horizontalCount + 1;
    return cols * COL_STEP + 10;
  }, [horizontalCount]);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);

    const settingColsPerRow =
      forceFiveCols
        ? 5
        : nonRollingColsSetting === "12"
        ? 12
        : nonRollingColsSetting === "5"
        ? 5
        : window.innerWidth > nonRollingAutoColsBreakpointPx
        ? 12
        : 5;
    const resolvedColsPerRow = inPlayerBar
      ? Math.min(settingColsPerRow, playerBarFitCols)
      : settingColsPerRow;
    const resolvedRowsToDisplay = inPlayerBar ? 1 : nonRollingRowsToDisplay;
    const totalRows = Math.ceil(solvesSafe.length / resolvedColsPerRow);
    setCurrentPage(Math.max(0, totalRows - resolvedRowsToDisplay));

    return () => window.removeEventListener("resize", handleResize);
  }, [
    inPlayerBar,
    forceFiveCols,
    nonRollingColsSetting,
    nonRollingRowsToDisplay,
    nonRollingAutoColsBreakpointPx,
    solvesSafe.length,
    playerBarFitCols,
  ]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (selection.selectionCount > 0) {
          e.preventDefault();
          selection.clearSelection();
        }
        if (bulkActions.showBulkTags) bulkActions.setShowBulkTags(false);
        if (bulkActions.showBulkMove) bulkActions.setShowBulkMove(false);
        if (bulkActions.showBulkShare) bulkActions.setShowBulkShare(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection, bulkActions]);

  useEffect(() => {
    bulkActions.setBulkMoveEvent(normalizeEventCode(currentEvent));
  }, [currentEvent]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    bulkActions.setBulkMoveSession(String(currentSession || "main"));
  }, [currentSession]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setHorizontalPage(0);
  }, [eventKey, currentSession, horizontalCount, horizontalScrollEnabled]);

  useEffect(() => {
    if (!sharedAverageMeta?.active) return undefined;
    if (typeof onRefreshSharedAverage !== "function") return undefined;

    const id = window.setInterval(() => {
      onRefreshSharedAverage();
    }, Math.max(3000, Number(sharedAverageRefreshMs) || 10000));

    return () => window.clearInterval(id);
  }, [sharedAverageMeta?.active, onRefreshSharedAverage, sharedAverageRefreshMs]);

  const times = useMemo(() => solvesSafe.map((s) => s?.time), [solvesSafe]);

  const overallCalc = useMemo(() => {
    let minIdx = -1;
    let maxIdx = -1;
    let minVal = null;
    let maxVal = null;

    for (let i = 0; i < times.length; i++) {
      const v = times[i];
      if (typeof v !== "number" || !isFinite(v)) continue;

      if (minVal === null || v < minVal) {
        minVal = v;
        minIdx = i;
      }
      if (maxVal === null || v > maxVal) {
        maxVal = v;
        maxIdx = i;
      }
    }

    try {
      getOveralls(times);
    } catch (e) {
      // ignore
    }

    return { minIdx, maxIdx, minVal, maxVal };
  }, [times]);

  const overallMin = overallCalc.minIdx;

  const canonicalSessionBestSingleMs = useMemo(() => {
    const value = Number(sessionBestSingleMs);
    return Number.isFinite(value) ? value : null;
  }, [sessionBestSingleMs]);
  const canonicalSessionWorstSingleMs = useMemo(() => {
    const value = Number(sessionWorstSingleMs);
    return Number.isFinite(value) ? value : null;
  }, [sessionWorstSingleMs]);

  // `solves` is often only the recently loaded window of a large session, so the
  // fills use the whole-session best/worst when we have them. Practice-mode
  // solves are all loaded (and the session stats describe the real session), so
  // practice keeps using the loaded min/max. A fresh solve that beats the cached
  // stat still wins via min/max until the stats refresh.
  // The color gradient keeps using the loaded min/max below.
  const overallMinValue = overallCalc.minVal;
  const overallMaxValue = overallCalc.maxVal;
  const useCanonicalExtremes = !practiceMode;
  const fillMinValue =
    useCanonicalExtremes && canonicalSessionBestSingleMs != null
      ? overallCalc.minVal == null
        ? canonicalSessionBestSingleMs
        : Math.min(canonicalSessionBestSingleMs, overallCalc.minVal)
      : overallCalc.minVal;
  const fillMaxValue =
    useCanonicalExtremes && canonicalSessionWorstSingleMs != null
      ? overallCalc.maxVal == null
        ? canonicalSessionWorstSingleMs
        : Math.max(canonicalSessionWorstSingleMs, overallCalc.maxVal)
      : overallCalc.maxVal;
  // Session-wide best/worst single, matched by value so tied solves all get the fill.
  const isOverallBestTime = (value) =>
    typeof value === "number" && fillMinValue != null && value === fillMinValue;
  const isOverallWorstTime = (value) =>
    typeof value === "number" &&
    fillMaxValue != null &&
    fillMaxValue !== fillMinValue &&
    value === fillMaxValue;

  const sessionSingleBeatByIndex = useMemo(() => {
    if (canonicalSessionBestSingleMs != null) {
      return solvesSafe.reduce((acc, solve, index) => {
        if (Number(solve?.time) === canonicalSessionBestSingleMs) {
          acc[index] = true;
        }
        return acc;
      }, {});
    }

    if (!practiceMode || overallMin < 0) return {};
    return { [overallMin]: true };
  }, [canonicalSessionBestSingleMs, overallMin, practiceMode, solvesSafe]);

  const colsPerRow = isHorizontal
    ? forceFiveCols
      ? 5
      : windowWidth > horizontalAutoColsBreakpointPx
      ? 12
      : 5
    : resolvedNonRollingColsPerRow;
  const rowsToDisplay = inPlayerBar ? 1 : isHorizontal ? rowsToShow : nonRollingRowsToDisplay;
  const homeCompactHorizontalStyle =
    !inPlayerBar &&
    isHorizontal &&
    colsPerRow === 5 &&
    windowWidth > compactHorizontalLargeMinWidthPx
      ? {
          "--home-timelist-scale": 1.16,
          "--home-timelist-padding-scale": 1.18,
          "--home-horizontal-cell-width": "82px",
          "--home-horizontal-cell-height": "36px",
        }
      : null;

  const maxPage = useMemo(() => {
    const denom = colsPerRow * rowsToDisplay;
    if (!denom) return 0;
    return Math.ceil(solvesSafe.length / denom) - 1;
  }, [solvesSafe.length, colsPerRow, rowsToDisplay]);

  const validCurrentPage = Math.min(Math.max(currentPage, 0), Math.max(0, maxPage));
  // The player bar pages back from the newest solve, so its default view is
  // always the last N solves rather than the current fixed block of N.
  const startIndex = inPlayerBar
    ? Math.max(
        0,
        solvesSafe.length -
          colsPerRow * rowsToDisplay * (Math.max(0, maxPage) - validCurrentPage + 1)
      )
    : validCurrentPage * colsPerRow * rowsToDisplay;

  const visibleSolves = useMemo(() => {
    const take = colsPerRow * rowsToDisplay;
    return solvesSafe.slice(startIndex, startIndex + take);
  }, [solvesSafe, startIndex, colsPerRow, rowsToDisplay]);

  const currentFiveIndices = useMemo(() => {
    return times.length > 5 ? Array.from({ length: 5 }, (_, i) => times.length - 5 + i) : [];
  }, [times.length]);

  const visibleRank01ByGlobalIndex = useMemo(() => {
    const items = visibleSolves.map((s, localIdx) => ({
      key: startIndex + localIdx,
      time: s?.time,
    }));
    return buildRank01Map(items);
  }, [visibleSolves, startIndex]);

  const derivedTotalSolveCount = useMemo(() => {
    const n0 = Number(totalSolveCount);
    if (Number.isFinite(n0) && n0 >= 0) return n0;

    const E = normalizeEventCode(eventKey || currentEvent);
    const S = String(currentSession || "main");

    const match = (sessionsList || []).find(
      (sess) => normalizeEventCode(sess?.Event) === E && String(sess?.SessionID || "main") === S
    );

    const stats = match?.Stats || match?.stats || null;
    const c =
      stats?.SolveCountTotal ??
      stats?.solveCountTotal ??
      stats?.SolveCount ??
      stats?.solveCount ??
      stats?.Count ??
      stats?.count ??
      match?.SolveCount ??
      match?.Count ??
      null;

    const n = Number(c);
    if (Number.isFinite(n) && n >= 0) return n;

    return null;
  }, [totalSolveCount, sessionsList, eventKey, currentEvent, currentSession]);

  const globalBaseIndex = useMemo(() => {
    if (!Number.isFinite(derivedTotalSolveCount)) return 0;
    const base = derivedTotalSolveCount - solvesSafe.length;
    return base > 0 ? base : 0;
  }, [derivedTotalSolveCount, solvesSafe.length]);

  const pagedWindow = useMemo(() => {
    const total = solvesSafe.length;
    const pageSize = horizontalCount;
    const maxP = Math.max(0, Math.ceil(total / pageSize) - 1);
    const p = Math.min(Math.max(horizontalPage, 0), maxP);

    const end = total - p * pageSize;
    const start = Math.max(0, end - pageSize);
    return { start, end, page: p, maxPage: maxP };
  }, [solvesSafe.length, horizontalCount, horizontalPage]);

  const horizontalSolves = useMemo(() => {
    if (!isHorizontal) return [];
    if (horizontalScrollEnabled) return solvesSafe;
    return solvesSafe.slice(pagedWindow.start, pagedWindow.end);
  }, [isHorizontal, horizontalScrollEnabled, solvesSafe, pagedWindow.start, pagedWindow.end]);

  const horizontalRank01ByKey = useMemo(() => {
    if (!isHorizontal) return {};
    if (horizontalScrollEnabled) {
      const items = horizontalSolves.map((s, i) => ({ key: i, time: s?.time }));
      return buildRank01Map(items);
    }

    const items = horizontalSolves.map((s, i) => ({
      key: pagedWindow.start + i,
      time: s?.time,
    }));
    return buildRank01Map(items);
  }, [isHorizontal, horizontalScrollEnabled, horizontalSolves, pagedWindow.start]);

  const sharedRows = useMemo(() => {
    return safeArray(sharedAverageMeta?.rows).map((row, idx) => ({
      index: Number.isFinite(Number(row?.index)) ? Number(row.index) : idx,
      scramble: row?.scramble || "",
      event: row?.event || "",
      yourTime: row?.yourTime ?? null,
      theirTime: row?.theirTime ?? null,
      peers: safeArray(row?.peers),
      complete: !!row?.complete,
    }));
  }, [sharedAverageMeta]);

  const derivedSharedCurrentIndex = useMemo(() => {
    if (Number.isFinite(Number(sharedAverageMeta?.currentIndex))) {
      return Number(sharedAverageMeta.currentIndex);
    }
    return findSharedCurrentIndex(sharedRows);
  }, [sharedAverageMeta, sharedRows]);

  const sharedMirrorRows = useMemo(
    () => buildSharedMirrorRows(sharedRows, colsPerRow),
    [sharedRows, colsPerRow]
  );

  const getPerfClassAndStyle = (value, min, max, rank01) => {
    if (timeColorMode === "binary") return { perfClass: "", perfStyle: null };

    if (timeColorMode === "index") {
      const h = hueGreenToRed(rank01);
      const c = hslColor(h, 100, 55);
      return { perfClass: "", perfStyle: { border: `2px solid ${c}` } };
    }

    if (typeof value !== "number" || !isFinite(value)) return { perfClass: "", perfStyle: null };
    if (typeof min !== "number" || !isFinite(min)) return { perfClass: "", perfStyle: null };
    if (typeof max !== "number" || !isFinite(max)) return { perfClass: "", perfStyle: null };
    if (max <= min) return { perfClass: "", perfStyle: null };

    const t = clamp01((value - min) / (max - min));

    if (timeColorMode === "bucket") {
      if (t <= 0.2) return { perfClass: "overall-border-min", perfStyle: null };
      if (t <= 0.4) return { perfClass: "faster", perfStyle: null };
      if (t <= 0.6) return { perfClass: "middle-fast", perfStyle: null };
      if (t <= 0.8) return { perfClass: "slower", perfStyle: null };
      return { perfClass: "overall-border-max", perfStyle: null };
    }

    const h = hueGreenToRed(t);
    const c = hslColor(h, 100, 55);
    return { perfClass: "", perfStyle: { border: `2px solid ${c}` } };
  };

  const handleSolvePrimaryAction = (solve, solveIndex) => {
    if (solve?.tags?.IsRelay && Array.isArray(solve.tags.RelayLegs)) {
      const legs = solve.tags.RelayLegs || [];
      const scrs = solve.tags.RelayScrambles || [];
      const timesArr = solve.tags.RelayLegTimes || [];

      const expanded = legs.map((ev, i) => ({
        solveRef: `RELAYLEG#${solve.solveRef || "local"}#${i}`,
        createdAt: solve.createdAt,
        event: ev,
        scramble: scrs[i] || "",
        time: timesArr[i] ?? 0,
        rawTimeMs: timesArr[i] ?? 0,
        finalTimeMs: timesArr[i] ?? 0,
        penalty: null,
        note: "",
        userID: user?.UserID,
        __readOnly: true,
      }));

      setSelectedSolveList(expanded);
      setSelectedSolveIndex(solveIndex);
      return;
    }

    setSelectedSolve({ ...solve, userID: user?.UserID });
    setSelectedSolveIndex(solveIndex);
  };

  const onSolveClick = (e, solve, solveIndex) => {
    const handledAsSelection = selection.handleSelectionClick(e, solveIndex);
    if (handledAsSelection) return;
    handleSolvePrimaryAction(solve, solveIndex);
  };

  const openAverageWindow = (slice) => {
    const solvesForAverage = Array.isArray(slice) ? slice.filter(Boolean) : [];
    if (!solvesForAverage.length) return;

    if (typeof onAverageClick === "function") {
      onAverageClick(solvesForAverage);
      return;
    }

    setSelectedSolveList(
      solvesForAverage.map((s) => ({
        ...s,
        userID: user?.UserID,
      }))
    );
  };

  const requestLoadMore = () => {
    if (!onLoadMore) return;
    if (!canLoadMore) return;
    if (isLoadingMore) return;

    const el = horizontalScrollRef.current;
    if (!el) return;

    pendingPrependRef.current = true;
    prevLenRef.current = solvesSafe.length;
    prevScrollLeftRef.current = el.scrollLeft;

    onLoadMore();
  };

  const onHorizontalScroll = () => {
    const el = horizontalScrollRef.current;
    if (!el) return;

    const nearRight = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
    isNearRightRef.current = nearRight;

    if (el.scrollLeft <= 2) {
      requestLoadMore();
    }
  };

  useLayoutEffect(() => {
    if (!horizontalScrollEnabled) return;
    const el = horizontalScrollRef.current;
    if (!el) return;

    const newLen = solvesSafe.length;
    const prevLen = prevLenRef.current;

    if (pendingPrependRef.current && newLen > prevLen) {
      const added = newLen - prevLen;
      const deltaPx = added * COL_STEP;

      const prevLeft = prevScrollLeftRef.current || 0;
      el.scrollLeft = prevLeft + deltaPx;

      pendingPrependRef.current = false;
      prevLenRef.current = newLen;
      return;
    }

    prevLenRef.current = newLen;
  }, [horizontalScrollEnabled, solvesSafe.length]);

  useEffect(() => {
    if (!isHorizontal) return;
    if (!horizontalScrollEnabled) return;

    const el = horizontalScrollRef.current;
    if (!el) return;

    isNearRightRef.current = true;

    requestAnimationFrame(() => {
      el.scrollLeft = el.scrollWidth;
    });
  }, [isHorizontal, horizontalScrollEnabled, eventKey, currentSession]);

  useEffect(() => {
    if (!isHorizontal) return;
    if (!horizontalScrollEnabled) return;

    const el = horizontalScrollRef.current;
    if (!el) return;
    if (pendingPrependRef.current) return;

    if (isNearRightRef.current) {
      requestAnimationFrame(() => {
        el.scrollLeft = el.scrollWidth;
      });
    }
  }, [isHorizontal, horizontalScrollEnabled, solvesSafe.length]);

  const { ao5ByKey, ao12ByKey } = useMemo(() => {
    const ao5 = {};
    const ao12 = {};

    if (!isHorizontal) return { ao5ByKey: ao5, ao12ByKey: ao12 };

    if (horizontalScrollEnabled) {
      for (let i = 0; i < horizontalSolves.length; i++) {
        if (i >= 4) {
          const slice = horizontalSolves.slice(i - 4, i + 1);
          ao5[i] = calculateAverage(slice.map((s) => s?.time), true).average;
        }
        if (i >= 11) {
          const slice = horizontalSolves.slice(i - 11, i + 1);
          ao12[i] = calculateAverage(slice.map((s) => s?.time), true).average;
        }
      }
      return { ao5ByKey: ao5, ao12ByKey: ao12 };
    }

    const start = pagedWindow.start;
    const end = pagedWindow.end;

    for (let gi = start; gi < end; gi++) {
      if (gi >= 4) {
        const slice = solvesSafe.slice(gi - 4, gi + 1);
        if (slice.length === 5) ao5[gi] = calculateAverage(slice.map((s) => s?.time), true).average;
      }
      if (gi >= 11) {
        const slice = solvesSafe.slice(gi - 11, gi + 1);
        if (slice.length === 12) {
          ao12[gi] = calculateAverage(slice.map((s) => s?.time), true).average;
        }
      }
    }

    return { ao5ByKey: ao5, ao12ByKey: ao12 };
  }, [
    isHorizontal,
    horizontalScrollEnabled,
    horizontalSolves,
    solvesSafe,
    pagedWindow.start,
    pagedWindow.end,
  ]);

  const horizontalBestWorst = useMemo(() => {
    if (!isHorizontal) {
      return {
        bestTimeIndex: -1,
        worstTimeIndex: -1,
        bestAo5Index: -1,
        worstAo5Index: -1,
        bestAo12Index: -1,
        worstAo12Index: -1,
      };
    }

    const timeValues = horizontalSolves.map((s) => s?.time);
    const { minIndex: bestTimeIndex, maxIndex: worstTimeIndex } =
      getExtremeIndexes(timeValues);

    const keyedAo5 = horizontalSolves.map((_, index) => {
      const key = horizontalScrollEnabled ? index : pagedWindow.start + index;
      return ao5ByKey[key];
    });
    const keyedAo12 = horizontalSolves.map((_, index) => {
      const key = horizontalScrollEnabled ? index : pagedWindow.start + index;
      return ao12ByKey[key];
    });

    const { minIndex: bestAo5Index, maxIndex: worstAo5Index } =
      getExtremeIndexes(keyedAo5);
    const { minIndex: bestAo12Index, maxIndex: worstAo12Index } =
      getExtremeIndexes(keyedAo12);

    return {
      bestTimeIndex,
      worstTimeIndex,
      bestAo5Index,
      worstAo5Index,
      bestAo12Index,
      worstAo12Index,
    };
  }, [
    isHorizontal,
    horizontalSolves,
    horizontalScrollEnabled,
    pagedWindow.start,
    ao5ByKey,
    ao12ByKey,
  ]);

  if (solvesSafe.length === 0 && (!sharedAverageMeta?.active || inPlayerBar)) {
    return (
      <div className="time-list-container" ref={timeListContainerRef}>
        <p>No solves available</p>
      </div>
    );
  }

  const rows = [];
  for (let i = 0; i < visibleSolves.length; i += colsPerRow) {
    const timesRow = visibleSolves.slice(i, i + colsPerRow);
    const averageData = calculateAverage(timesRow.map((solve) => solve.time), true);
    // Player bar: the end cell is the ao12 ending at the row's last solve
    // (blank until there are 12 solves); elsewhere it's the row's average.
    const rowLastIndex = startIndex + i + timesRow.length - 1;
    const endCellSlice = inPlayerBar
      ? rowLastIndex >= 11
        ? solvesSafe.slice(rowLastIndex - 11, rowLastIndex + 1)
        : null
      : timesRow;
    const endCellText = endCellSlice
      ? formatTime(
          inPlayerBar
            ? calculateAverage(endCellSlice.map((s) => s?.time), true).average
            : averageData.average,
          true
        )
      : "–";
    const rowNumericTimes = timesRow
      .map((solve, index) => ({
        index,
        time: solve?.time,
      }))
      .filter((entry) => typeof entry.time === "number" && isFinite(entry.time));

    const rowBestLocalIndex = rowNumericTimes.length
      ? rowNumericTimes.reduce(
          (best, entry) => (best == null || entry.time < best.time ? entry : best),
          null
        )?.index ?? null
      : null;
    const rowWorstLocalIndex = rowNumericTimes.length
      ? rowNumericTimes.reduce(
          (worst, entry) => (worst == null || entry.time > worst.time ? entry : worst),
          null
        )?.index ?? null
      : null;

    rows.push(
      <tr key={i}>
        {timesRow.map((solve, index) => {
          const solveIndex = startIndex + i + index;
          const isBest = isOverallBestTime(solve?.time);
          const isWorst = isOverallWorstTime(solve?.time);
          const isRowBest = index === rowBestLocalIndex;
          const isRowWorst = index === rowWorstLocalIndex;
          const isCurrentFive = currentFiveIndices.includes(solveIndex);
          const beatSessionSingle = !!sessionSingleBeatByIndex[solveIndex];

          const rank01 =
            timeColorMode === "index" ? visibleRank01ByGlobalIndex[solveIndex] ?? 0 : 0;

          const { perfClass, perfStyle } =
            !isBest && !isWorst
              ? getPerfClassAndStyle(solve.time, overallMinValue, overallMaxValue, rank01)
              : { perfClass: "", perfStyle: null };

          const selected = selection.isIndexSelected(solveIndex);

          const selectStyleInline = selected
            ? {
                outline: "2px solid rgba(46,196,182,0.95)",
                outlineOffset: "-2px",
                boxShadow: "0 0 0 3px rgba(46,196,182,0.18)",
              }
            : null;

          return (
            <td
              className={`TimeItem ${perfClass} ${
                isBest ? "overall-border-min overall-fill-min" : ""
              } ${isWorst ? "overall-border-max overall-fill-max" : ""} ${
                isRowBest && !isBest && !isWorst ? "row-border-min" : ""
              } ${isRowWorst && !isBest && !isWorst ? "row-border-max" : ""} ${isCurrentFive ? "current-five" : ""} ${
                beatSessionSingle ? "session-single-beaten" : ""
              } ${offlineRunStartRefs.has(solve?.solveRef) ? "offline-run-start" : ""} ${timeLengthClass(
                formatTime(solve.time, false, solve.penalty)
              )}`}
              data-bulk-select-item="true"
              style={{ ...(perfStyle || {}), ...(selectStyleInline || {}) }}
              key={index}
              title={offlineRunStartRefs.has(solve?.solveRef) ? "Offline solves start here - not yet synced to your profile" : undefined}
              onClick={(e) => onSolveClick(e, solve, solveIndex)}
              onMouseDown={(e) => {
                if (e.shiftKey || e.ctrlKey || e.metaKey || selection.selectionCount > 0) {
                  e.preventDefault();
                }
              }}
            >
              {formatTime(solve.time, false, solve.penalty)}
              <span
                className="delete-icon"
                onClick={(e) => {
                  e.stopPropagation();
                  if (canMutateSolve(solve)) {
                    deleteTime(practiceMode ? solveIndex : solve.solveRef);
                  }
                }}
              >
                x
              </span>
            </td>
          );
        })}
        {timesRow.length < colsPerRow &&
          [...Array(colsPerRow - timesRow.length)].map((_, index) => (
            <td className="TimeItem" key={colsPerRow + index}>
              &nbsp;
            </td>
          ))}
        <td
          className={`TimeItem current-five averageCell nonRollingAverageCell ${timeLengthClass(
            endCellText
          )}`}
          title={inPlayerBar ? "Ao12 ending at the last solve shown" : undefined}
          onClick={endCellSlice ? () => openAverageWindow(endCellSlice) : undefined}
        >
          {endCellText}
        </td>
      </tr>
    );

    // Player bar: rolling ao5 ending at each solve, in a slim row underneath.
    if (inPlayerBar) {
      rows.push(
        <tr key={`ao5-${i}`} className="playerbar-ao5-row">
          {Array.from({ length: colsPerRow }, (_, index) => {
            const solveIndex = startIndex + i + index;
            const slice =
              index < timesRow.length && solveIndex >= 4
                ? solvesSafe.slice(solveIndex - 4, solveIndex + 1)
                : null;
            const avg = slice ? calculateAverage(slice.map((s) => s?.time), true).average : null;
            return (
              <td
                key={index}
                className={`playerbar-ao5 ${slice ? "playerbar-ao5--clickable" : ""}`}
                title={slice ? "Ao5 ending at this solve" : undefined}
                onClick={slice ? () => openAverageWindow(slice) : undefined}
              >
                {slice ? formatTime(avg, true) : ""}
              </td>
            );
          })}
          <td className="playerbar-ao5 playerbar-ao5--label">ao12</td>
        </tr>
      );
    }
  }

  const goToPreviousPage = () => {
    if (validCurrentPage > 0) setCurrentPage(validCurrentPage - 1);
  };

  const goToNextPage = () => {
    if ((validCurrentPage + 1) * rowsToDisplay * colsPerRow < solvesSafe.length) {
      setCurrentPage(validCurrentPage + 1);
    }
  };

  const canPageOlder = !horizontalScrollEnabled && pagedWindow.page < pagedWindow.maxPage;
  const canPageNewer = !horizontalScrollEnabled && pagedWindow.page > 0;

  const pageOlder = () => {
    if (!canPageOlder) return;
    setHorizontalPage((p) => p + 1);
  };

  const pageNewer = () => {
    if (!canPageNewer) return;
    setHorizontalPage((p) => Math.max(0, p - 1));
  };

  const {
    bestTimeIndex,
    worstTimeIndex,
    bestAo5Index,
    worstAo5Index,
    bestAo12Index,
    worstAo12Index,
  } = horizontalBestWorst;

  const getKeyForIndex = (localIndex) => {
    if (horizontalScrollEnabled) return localIndex;
    return pagedWindow.start + localIndex;
  };

  const getSolveNumberForIndex = (localIndex) => {
    const globalIdx = horizontalScrollEnabled ? localIndex : pagedWindow.start + localIndex;
    return globalBaseIndex + globalIdx + 1;
  };

  const canMutateSolve = (solve) =>
    practiceMode ? hasMutableSolveRef(solve) : hasRealSolveRef(solve);

  const selectedSolveListIsMutable =
    Array.isArray(selectedSolveList) && selectedSolveList.every((s) => hasRealSolveRef(s));

  const renderVerticalList = () => {
    const total = solvesSafe.length;
    const pageSize = verticalScrollEnabled ? verticalScrollCount : VERTICAL_PAGE_SIZE;
    const maxVerticalPage = Math.max(0, Math.ceil(total / pageSize) - 1);
    const page = verticalScrollEnabled
      ? 0
      : Math.min(Math.max(verticalPage, 0), maxVerticalPage);
    const end = total - page * pageSize;
    const start = Math.max(0, end - pageSize);

    const pageIndices = [];
    for (let gi = end - 1; gi >= start; gi--) pageIndices.push(gi);
    const newestFirst = verticalNewestFirst;
    if (!newestFirst) pageIndices.reverse();

    // The button at the top always pages toward whatever sits above the visible rows.
    const pageButton = (towardOlder, direction) => (
      <button
        type="button"
        className="vertical-nav-btn"
        data-bulk-keep-selection="true"
        onClick={() => setVerticalPage(page + (towardOlder ? 1 : -1))}
        disabled={towardOlder ? page >= maxVerticalPage : page === 0}
        title={`${towardOlder ? "Older" : "Newer"} (${pageSize})`}
      >
        <NavigationArrow direction={direction} style={navigationArrowStyle} />
      </button>
    );

    const rank01ByIndex = buildRank01Map(
      pageIndices.map((gi) => ({ key: gi, time: solvesSafe[gi]?.time }))
    );

    const averageAt = (gi, size) => {
      if (gi < size - 1) return null;
      const slice = solvesSafe.slice(gi - size + 1, gi + 1);
      return { slice, value: calculateAverage(slice.map((s) => s?.time), true).average };
    };

    return (
      <div
        className={`vertical-time-list${
          verticalScrollEnabled ? " vertical-time-list--scroll" : ""
        }`}
        ref={verticalListRef}
      >
        {verticalScrollEnabled ? null : pageButton(!newestFirst, "up")}

        <table
          className="TimeList TimeList--vertical"
          style={
            verticalScrollEnabled ? undefined : { "--vertical-row-scale": verticalFit.scale }
          }
        >
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>AO5</th>
              <th>AO12</th>
            </tr>
          </thead>
          <tbody
            ref={verticalScrollRef}
            style={verticalScrollEnabled ? undefined : { rowGap: `${verticalFit.gap}px` }}
            onScroll={verticalScrollEnabled ? onVerticalScroll : undefined}
          >
            {pageIndices.map((gi) => {
              const solve = solvesSafe[gi];
              const isBest = isOverallBestTime(solve?.time);
              const isWorst = isOverallWorstTime(solve?.time);
              const rank01 = timeColorMode === "index" ? rank01ByIndex[gi] ?? 0 : 0;
              const { perfClass, perfStyle } =
                !isBest && !isWorst
                  ? getPerfClassAndStyle(solve.time, overallMinValue, overallMaxValue, rank01)
                  : { perfClass: "", perfStyle: null };
              const selectStyleInline = selection.isIndexSelected(gi)
                ? {
                    outline: "2px solid rgba(46,196,182,0.95)",
                    outlineOffset: "-2px",
                    boxShadow: "0 0 0 3px rgba(46,196,182,0.18)",
                  }
                : null;
              const ao5 = averageAt(gi, 5);
              const ao12 = averageAt(gi, 12);

              return (
                <tr key={solve?.solveRef || gi}>
                  <td className="vertical-solve-number">{globalBaseIndex + gi + 1}</td>
                  <td
                    className={`TimeItem ${perfClass} ${
                      isBest ? "overall-border-min overall-fill-min" : ""
                    } ${isWorst ? "overall-border-max overall-fill-max" : ""} ${sessionSingleBeatByIndex[gi] ? "session-single-beaten" : ""} ${
                      offlineRunStartRefs.has(solve?.solveRef) ? "offline-run-start" : ""
                    }`}
                    data-bulk-select-item="true"
                    style={{ ...(perfStyle || {}), ...(selectStyleInline || {}) }}
                    title={offlineRunStartRefs.has(solve?.solveRef) ? "Offline solves start here - not yet synced to your profile" : undefined}
                    onClick={(e) => onSolveClick(e, solve, gi)}
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.ctrlKey || e.metaKey || selection.selectionCount > 0) {
                        e.preventDefault();
                      }
                    }}
                  >
                    {formatTime(solve.time, false, solve.penalty)}
                    <span
                      className="delete-icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (canMutateSolve(solve)) {
                          deleteTime(practiceMode ? gi : solve.solveRef);
                        }
                      }}
                    >
                      x
                    </span>
                  </td>
                  <td
                    className="vertical-average"
                    onClick={() => ao5 && openAverageWindow(ao5.slice)}
                  >
                    {ao5 ? formatTime(ao5.value, true) : ""}
                  </td>
                  <td
                    className="vertical-average"
                    onClick={() => ao12 && openAverageWindow(ao12.slice)}
                  >
                    {ao12 ? formatTime(ao12.value, true) : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {verticalScrollEnabled ? null : pageButton(newestFirst, "down")}

        {selectedSolve && (
          <Detail
            solve={selectedSolve}
            userID={user?.UserID}
            profileColor={user?.Color || user?.color || "#2EC4B6"}
            onClose={() => setSelectedSolve(null)}
            deleteTime={() => {
              if (canMutateSolve(selectedSolve)) {
                deleteTime(
                  practiceMode
                    ? solvesSafe.findIndex((s) => s?.solveRef === selectedSolve?.solveRef)
                    : selectedSolve.solveRef
                );
              }
            }}
            addPost={addPost}
            saveToProfile={saveToProfile}
            applyPenalty={canMutateSolve(selectedSolve) ? applyPenalty : null}
            setSessions={setSessions}
            sessionsList={sessionsList}
            tagConfig={tagConfig}
            cubeModelOptions={cubeModelOptions}
            discoveredTagOptions={discoveredTagOptions}
            tagColors={tagColors}
            onTagColorsChange={onTagColorsChange}
          />
        )}
      </div>
    );
  };

  return (
    <div
      className="time-list-container"
      ref={timeListContainerRef}
      style={homeCompactHorizontalStyle || undefined}
    >
      <BulkSolveControls
        selectionCount={selection.selectionCount}
        clearSelection={selection.clearSelection}
        showBulkTags={bulkActions.showBulkTags}
        setShowBulkTags={bulkActions.setShowBulkTags}
        showBulkMove={bulkActions.showBulkMove}
        setShowBulkMove={bulkActions.setShowBulkMove}
        showBulkShare={bulkActions.showBulkShare}
        setShowBulkShare={bulkActions.setShowBulkShare}
        openBulkTags={bulkActions.openBulkTags}
        openBulkMove={bulkActions.openBulkMove}
        openBulkShare={bulkActions.openBulkShare}
        bulkTagMode={bulkActions.bulkTagMode}
        setBulkTagMode={bulkActions.setBulkTagMode}
        bulkCubeModel={bulkActions.bulkCubeModel}
        setBulkCubeModel={bulkActions.setBulkCubeModel}
        bulkCrossColor={bulkActions.bulkCrossColor}
        setBulkCrossColor={bulkActions.setBulkCrossColor}
        bulkTimerInput={bulkActions.bulkTimerInput}
        setBulkTimerInput={bulkActions.setBulkTimerInput}
        bulkSolveSource={bulkActions.bulkSolveSource}
        setBulkSolveSource={bulkActions.setBulkSolveSource}
        bulkCustom1={bulkActions.bulkCustom1}
        setBulkCustom1={bulkActions.setBulkCustom1}
        bulkCustom2={bulkActions.bulkCustom2}
        setBulkCustom2={bulkActions.setBulkCustom2}
        bulkCustom3={bulkActions.bulkCustom3}
        setBulkCustom3={bulkActions.setBulkCustom3}
        bulkCustom4={bulkActions.bulkCustom4}
        setBulkCustom4={bulkActions.setBulkCustom4}
        bulkCustom5={bulkActions.bulkCustom5}
        setBulkCustom5={bulkActions.setBulkCustom5}
        bulkMoveEvent={bulkActions.bulkMoveEvent}
        setBulkMoveEvent={bulkActions.setBulkMoveEvent}
        bulkMoveSession={bulkActions.bulkMoveSession}
        setBulkMoveSession={bulkActions.setBulkMoveSession}
        bulkShareNote={bulkActions.bulkShareNote}
        setBulkShareNote={bulkActions.setBulkShareNote}
        getSessionsForEvent={bulkActions.getSessionsForEvent}
        bulkMoveEventOptions={bulkActions.bulkMoveEventOptions}
        bulkStatus={bulkActions.bulkStatus}
        dismissBulkStatus={bulkActions.dismissBulkStatus}
        tagConfig={tagConfig}
        cubeModelOptions={cubeModelOptions}
        discoveredTagOptions={discoveredTagOptions}
        tagColors={tagColors}
        onTagColorsChange={onTagColorsChange}
        profileColor={user?.Color || user?.color || "#2EC4B6"}
        applyBulkTags={bulkActions.applyBulkTags}
        applyBulkMove={bulkActions.applyBulkMove}
        applyBulkDelete={bulkActions.applyBulkDelete}
        applyBulkShare={bulkActions.applyBulkShare}
        enableShare={true}
      />

      {!!onLoadMore && horizontalScrollEnabled && !isVertical && (
        <div className="timelist-loadmore">
          <button
            type="button"
            onClick={() => requestLoadMore()}
            disabled={!canLoadMore || isLoadingMore}
            className="timelist-loadmore-btn"
          >
            {isLoadingMore ? "Loading…" : "Load more"}
          </button>
        </div>
      )}

      {solvesSafe.length > 0 && (isVertical ? renderVerticalList() : isHorizontal ? (
        <div className="horizontal-shell">
          {!horizontalScrollEnabled && (
            <button
              type="button"
              className="horizontal-nav-btn"
              data-bulk-keep-selection="true"
              onClick={pageOlder}
              disabled={!canPageOlder}
              title={`Older (${horizontalCount})`}
            >
              <NavigationArrow direction="left" style={navigationArrowStyle} />
            </button>
          )}

          <div
            className={`horizontal-time-list ${horizontalScrollEnabled ? "" : "no-scroll"}`}
            ref={horizontalScrollEnabled ? horizontalScrollRef : null}
            onScroll={horizontalScrollEnabled ? onHorizontalScroll : undefined}
            title={
              horizontalScrollEnabled
                ? "Scroll left for older solves. Scroll all the way left to auto-load more (if enabled)."
                : `Use arrows to jump by ${horizontalCount} solves`
            }
            style={{
              "--cols": horizontalSolves.length,
              maxWidth: horizontalScrollEnabled ? `${horizontalMaxWidthPx}px` : "unset",
              margin: "0 auto",
            }}
          >
            <div className="horizontal-row ao12-row" style={{ "--cols": horizontalSolves.length }}>
              {horizontalSolves.map((_, index) => {
                const key = getKeyForIndex(index);
                const avg = ao12ByKey[key];
                if (avg == null) return <div key={index} className="ao12 empty TimeItem"></div>;

                const textClass =
                  index === bestAo12Index
                    ? "best-time"
                    : index === worstAo12Index
                    ? "worst-time"
                    : "";

                const globalIdx = key;
                const slice = solvesSafe.slice(globalIdx - 11, globalIdx + 1);

                return (
                  <div
                    key={index}
                    className={`ao12 TimeItem ${textClass} ${timeLengthClass(formatTime(avg, true))}`}
                    onClick={() => openAverageWindow(slice)}
                  >
                    {formatTime(avg, true)}
                  </div>
                );
              })}
              <div className="TimeItem row-label">AO12</div>
            </div>

            <div className="horizontal-row ao5-row" style={{ "--cols": horizontalSolves.length }}>
              {horizontalSolves.map((_, index) => {
                const key = getKeyForIndex(index);
                const avg = ao5ByKey[key];
                if (avg == null) return <div key={index} className="ao5 empty TimeItem"></div>;

                const textClass =
                  index === bestAo5Index
                    ? "best-time"
                    : index === worstAo5Index
                    ? "worst-time"
                    : "";

                const globalIdx = key;
                const slice = solvesSafe.slice(globalIdx - 4, globalIdx + 1);

                return (
                  <div
                    key={index}
                    className={`ao5 TimeItem ${textClass} ${timeLengthClass(formatTime(avg, true))}`}
                    onClick={() => openAverageWindow(slice)}
                  >
                    {formatTime(avg, true)}
                  </div>
                );
              })}
              <div className="TimeItem row-label">AO5</div>
            </div>

            <div className="horizontal-row times-row" style={{ "--cols": horizontalSolves.length }}>
              {horizontalSolves.map((solve, index) => {
                const key = getKeyForIndex(index);
                const globalIdx = key;

                const tval = solve?.time;
                const isOverallBest = isOverallBestTime(solve?.time);
                const isOverallWorst = isOverallWorstTime(solve?.time);
                const isBest = index === bestTimeIndex;
                const isWorst = index === worstTimeIndex;
                const beatSessionSingle = !!sessionSingleBeatByIndex[globalIdx];

                const rank01 = timeColorMode === "index" ? horizontalRank01ByKey[key] ?? 0 : 0;

                const { perfClass, perfStyle } =
                  !isBest && !isWorst && !isOverallBest && !isOverallWorst
                    ? getPerfClassAndStyle(tval, overallMinValue, overallMaxValue, rank01)
                    : { perfClass: "", perfStyle: null };

                const selected = selection.isIndexSelected(globalIdx);
                const selectStyleInline = selected
                  ? {
                      outline: "2px solid rgba(46,196,182,0.95)",
                      outlineOffset: "-2px",
                      boxShadow: "0 0 0 3px rgba(46,196,182,0.18)",
                    }
                  : null;

                return (
                  <div
                    key={index}
                    className={`TimeItem ${perfClass} ${
                      isOverallBest
                        ? "overall-fill-min"
                        : isOverallWorst
                        ? "overall-fill-max"
                        : isBest
                        ? "dashed-border-min"
                        : isWorst
                        ? "dashed-border-max"
                        : ""
                    } ${beatSessionSingle ? "session-single-beaten" : ""} ${
                      offlineRunStartRefs.has(solve?.solveRef) ? "offline-run-start" : ""
                    } ${timeLengthClass(formatTime(tval, false, solve?.penalty))}`}
                    data-bulk-select-item="true"
                    style={{ ...(perfStyle || {}), ...(selectStyleInline || {}) }}
                    title={offlineRunStartRefs.has(solve?.solveRef) ? "Offline solves start here - not yet synced to your profile" : undefined}
                    onClick={(e) => onSolveClick(e, solve, globalIdx)}
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.ctrlKey || e.metaKey || selection.selectionCount > 0) {
                        e.preventDefault();
                      }
                    }}
                  >
                    {formatTime(tval, false, solve?.penalty)}
                    <span
                      className="delete-icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (canMutateSolve(solve)) {
                          deleteTime(practiceMode ? globalIdx : solve.solveRef);
                        }
                      }}
                    >
                      x
                    </span>
                  </div>
                );
              })}
              <div className="TimeItem row-label time-label">TIME</div>
            </div>

            <div className="horizontal-row count-row" style={{ "--cols": horizontalSolves.length }}>
              {horizontalSolves.map((_, index) => {
                const realSolveNumber = getSolveNumberForIndex(index);
                return (
                  <div key={index} className="solve-count TimeItem">
                    {realSolveNumber}
                  </div>
                );
              })}
              <div className="TimeItem row-label">SOLVE #</div>
            </div>

            {selectedSolve && (
              <Detail
                solve={selectedSolve}
                userID={user?.UserID}
                profileColor={user?.Color || user?.color || "#2EC4B6"}
                onClose={() => setSelectedSolve(null)}
                deleteTime={() => {
                  if (canMutateSolve(selectedSolve)) {
                    deleteTime(
                      practiceMode
                        ? solvesSafe.findIndex((solve) => solve?.solveRef === selectedSolve?.solveRef)
                        : selectedSolve.solveRef
                    );
                  }
                }}
                addPost={addPost}
                saveToProfile={saveToProfile}
                applyPenalty={canMutateSolve(selectedSolve) ? applyPenalty : null}
                setSessions={setSessions}
                sessionsList={sessionsList}
                tagConfig={tagConfig}
                cubeModelOptions={cubeModelOptions}
                discoveredTagOptions={discoveredTagOptions}
                tagColors={tagColors}
                onTagColorsChange={onTagColorsChange}
              />
            )}

            {selectedSolveList && (
              <Detail
                solve={selectedSolveList}
                userID={user?.UserID}
                profileColor={user?.Color || user?.color || "#2EC4B6"}
                onClose={() => setSelectedSolveList(null)}
                deleteTime={() => {}}
                applyPenalty={selectedSolveListIsMutable ? applyPenalty : null}
                addPost={() =>
                  addPost({
                    note: "Average solve group",
                    event: selectedSolveList[0]?.event,
                    solveList: selectedSolveList,
                    comments: [],
                  })
                }
                saveToProfile={
                  typeof saveToProfile === "function"
                    ? () =>
                        saveToProfile({
                          note: "Average solve group",
                          event: selectedSolveList[0]?.event,
                          solveList: selectedSolveList,
                          comments: [],
                        })
                    : null
                }
                setSessions={setSessions}
                sessionsList={sessionsList}
                tagConfig={tagConfig}
                cubeModelOptions={cubeModelOptions}
                discoveredTagOptions={discoveredTagOptions}
                tagColors={tagColors}
                onTagColorsChange={onTagColorsChange}
              />
            )}
          </div>

          {!horizontalScrollEnabled && (
            <button
              type="button"
              className="horizontal-nav-btn"
              data-bulk-keep-selection="true"
              onClick={pageNewer}
              disabled={!canPageNewer}
              title={`Newer (${horizontalCount})`}
            >
              <NavigationArrow direction="right" style={navigationArrowStyle} />
            </button>
          )}
        </div>
      ) : (
        <div className="time-list-content">
          {!inPlayerBar && sharedAverageMeta?.active && sharedMirrorRows.length > 0 && (
            <div className="timeListSharedMirror">
              <div className="timeListSharedMirrorHeader">
                <span className="timeListSharedMirrorName">
                  {sharedAverageMeta?.theirLabel || "Them"}
                </span>
                <span className="timeListSharedMirrorMeta">
                  {derivedSharedCurrentIndex === -1
                    ? "Complete"
                    : `Round ${derivedSharedCurrentIndex + 1} / ${safeArray(sharedRows).length || sharedAverageMeta?.count || 0}`}
                </span>
                {((typeof onRefreshSharedAverage === "function") ||
                  (sharedAverageMeta?.active && typeof onLeaveSharedSession === "function")) && (
                  <div className="timeListSharedMirrorActions">
                    {typeof onRefreshSharedAverage === "function" && (
                      <button
                        type="button"
                        className="timeListSharedMirrorRefresh"
                        onClick={() => onRefreshSharedAverage()}
                      >
                        Refresh
                      </button>
                    )}
                    {sharedAverageMeta?.active && typeof onLeaveSharedSession === "function" && (
                      <button
                        type="button"
                        className="timeListSharedMirrorRefresh"
                        onClick={() => onLeaveSharedSession()}
                      >
                        Exit
                      </button>
                    )}
                  </div>
                )}
              </div>

              <table
                className="TimeList TimeList--sharedMirror"
                style={{ "--timelist-cols": colsPerRow }}
              >
                <tbody>
                  {sharedMirrorRows.map((rowGroup, rowIdx) => (
                    <tr key={`shared-${rowIdx}`}>
                      {rowGroup.map((row, index) => {
                        const primaryPeer = safeArray(row?.peers)[0];
                        const value = Number.isFinite(Number(row?.theirTime))
                          ? Number(row.theirTime)
                          : Number.isFinite(Number(primaryPeer?.time))
                          ? Number(primaryPeer.time)
                          : null;

                        return (
                          <td
                            key={`shared-${row.index}-${index}`}
                            className={`TimeItem ${
                              row.index === derivedSharedCurrentIndex ? "current-five" : ""
                            }`}
                            title={`Round ${row.index + 1}${row?.scramble ? `: ${row.scramble}` : ""}`}
                          >
                            {value != null ? formatTime(value) : "—"}
                          </td>
                        );
                      })}
                      {rowGroup.length < colsPerRow &&
                        [...Array(colsPerRow - rowGroup.length)].map((_, index) => (
                          <td className="TimeItem" key={`shared-pad-${rowIdx}-${index}`}>
                            &nbsp;
                          </td>
                        ))}
                      <td className="TimeItem current-five averageCell">
                        {sharedAverageMeta?.theirLabel || "Them"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <table
            className="TimeList TimeList--nonRolling"
            style={{ "--timelist-cols": colsPerRow }}
          >
            <tbody>{rows}</tbody>
          </table>

          {selectedSolve && (
            <Detail
              solve={selectedSolve}
              userID={user?.UserID}
              profileColor={user?.Color || user?.color || "#2EC4B6"}
              onClose={() => setSelectedSolve(null)}
              deleteTime={() => {
                if (canMutateSolve(selectedSolve)) {
                  deleteTime(
                    practiceMode
                      ? solvesSafe.findIndex((solve) => solve?.solveRef === selectedSolve?.solveRef)
                      : selectedSolve.solveRef
                  );
                }
              }}
              addPost={addPost}
              saveToProfile={saveToProfile}
              applyPenalty={canMutateSolve(selectedSolve) ? applyPenalty : null}
              setSessions={setSessions}
              sessionsList={sessionsList}
              tagConfig={tagConfig}
              cubeModelOptions={cubeModelOptions}
              discoveredTagOptions={discoveredTagOptions}
              tagColors={tagColors}
              onTagColorsChange={onTagColorsChange}
            />
          )}

          {selectedSolveList && (
            <Detail
              solve={selectedSolveList}
              userID={user?.UserID}
              profileColor={user?.Color || user?.color || "#2EC4B6"}
              onClose={() => setSelectedSolveList(null)}
              deleteTime={() => {}}
              addPost={() =>
                addPost({
                  note: "Average solve group",
                  event: selectedSolveList[0]?.event,
                  solveList: selectedSolveList,
                  comments: [],
                })
              }
              saveToProfile={
                typeof saveToProfile === "function"
                  ? () =>
                      saveToProfile({
                        note: "Average solve group",
                        event: selectedSolveList[0]?.event,
                        solveList: selectedSolveList,
                        comments: [],
                      })
                  : null
              }
              applyPenalty={selectedSolveListIsMutable ? applyPenalty : null}
              setSessions={setSessions}
              sessionsList={sessionsList}
              tagConfig={tagConfig}
              cubeModelOptions={cubeModelOptions}
              discoveredTagOptions={discoveredTagOptions}
              tagColors={tagColors}
              onTagColorsChange={onTagColorsChange}
            />
          )}
        </div>
      ))}

      {!isHorizontal && !isVertical && solvesSafe.length > 0 && (
        <div className="pagination-buttons" data-bulk-keep-selection="true">
          <button onClick={goToPreviousPage} disabled={validCurrentPage === 0}>
            <NavigationArrow direction={inPlayerBar ? "left" : "up"} style={navigationArrowStyle} />
          </button>
          <button
            onClick={goToNextPage}
            disabled={(validCurrentPage + 1) * rowsToDisplay * colsPerRow >= solvesSafe.length}
          >
            <NavigationArrow direction={inPlayerBar ? "right" : "down"} style={navigationArrowStyle} />
          </button>
        </div>
      )}
    </div>
  );
}

export default TimeList;
