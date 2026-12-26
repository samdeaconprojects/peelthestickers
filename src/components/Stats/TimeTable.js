import React, { useEffect, useMemo, useState } from "react";
import { maxOf, minOf } from "../../utils/arrayExtremes";
import PropTypes from "prop-types";
import "./TimeTable.css";
import { formatTime, calculateAverage, getExtremeIndexes } from "../TimeList/TimeUtils";
import TimeItem from "../TimeList/TimeItem";
import Detail from "../Detail/Detail";
import useSolveSelection from "../../hooks/useSolveSelection";
import useBulkSolveActions from "../../hooks/useBulkSolveActions";
import BulkSolveControls from "../SolveBulk/BulkSolveControls";
import StrictAverageList from "./StrictAverageList";
import { normalizeEventCode } from "../SolveBulk/solveBulkUtils";
import { useSettings } from "../../contexts/SettingsContext";
import {
  SHARED_TAG_FIELDS,
  getAlgorithmTagDisplayValue,
  getSolveTagValue,
  getTagChipStyle,
} from "../TagBar/tagUtils";
import "../TagBar/TagBar.css";

// Mirrors the home tag bar: these always show when set; the automatic fields
// (timer input / solve source) only show if the home bar has them switched on.
const ALWAYS_SHOWN_TAG_FIELDS = new Set(["CubeModel", "CrossColor", "Method"]);
const AUTOMATIC_TAG_FIELDS = new Set(["TimerInput", "SolveSource"]);

function getHomeTagVisibility(settings, eventKey, sessionID) {
  const byEvent = settings?.homeTagVisibilityBySession;
  if (!byEvent || typeof byEvent !== "object") return {};
  const eventVisibility = byEvent[String(eventKey || "").trim().toUpperCase()] || {};
  const sessionVisibility = eventVisibility[String(sessionID || "main").trim() || "main"];
  return sessionVisibility && typeof sessionVisibility === "object" ? sessionVisibility : {};
}

// Scope-down sizes; only the ones smaller than what is loaded are offered.
const TABLE_LIMITS = ["12", "25", "50", "100", "250", "500", "1000", "all"];
const DEFAULT_SORT_DIRECTION = { date: "desc", time: "asc" };
const DEFAULT_BOLD_PERF_COLORS = {
  fastest: "#00ff00",
  faster: "#00e676",
  "middle-fast": "#ffff00",
  slower: "#ffa500",
  slowest: "#ff0000",
};

function interpolateHexColor(a, b, ratio) {
  const safeRatio = Math.min(1, Math.max(0, Number(ratio) || 0));
  const parse = (hex) => String(hex || "").replace("#", "");
  const start = parse(a);
  const end = parse(b);
  if (start.length !== 6 || end.length !== 6) return a || b || "#ffffff";

  const parts = [0, 2, 4].map((offset) => {
    const av = parseInt(start.slice(offset, offset + 2), 16);
    const bv = parseInt(end.slice(offset, offset + 2), 16);
    return Math.round(av + (bv - av) * safeRatio).toString(16).padStart(2, "0");
  });

  return `#${parts.join("")}`;
}

function resolvePaletteColor(style, ratio, fallback = "#2EC4B6") {
  const safeRatio = Math.min(1, Math.max(0, Number(ratio) || 0));
  if (!style) return fallback;
  if (style.mode === "gradient" && Array.isArray(style.stops) && style.stops.length >= 3) {
    if (safeRatio <= 0.5) {
      return interpolateHexColor(style.stops[0], style.stops[1], safeRatio / 0.5);
    }
    return interpolateHexColor(style.stops[1], style.stops[2], (safeRatio - 0.5) / 0.5);
  }
  return style.primary || fallback;
}

function getPerfRatio(perfClass) {
  switch (perfClass) {
    case "fastest":
      return 0.1;
    case "faster":
      return 0.3;
    case "middle-fast":
      return 0.5;
    case "slower":
      return 0.7;
    case "slowest":
      return 0.9;
    default:
      return null;
  }
}

function getPerfBorderColor(perfClass, paletteStyle) {
  if (!perfClass) return null;
  if (!paletteStyle) return DEFAULT_BOLD_PERF_COLORS[perfClass] || null;
  const ratio = getPerfRatio(perfClass);
  if (ratio == null) return null;
  return resolvePaletteColor(paletteStyle, ratio, paletteStyle.primary || "#2EC4B6");
}

export function buildPerfBorderStyle(perfClass, paletteStyle, borderStyle = "solid") {
  const borderColor = getPerfBorderColor(perfClass, paletteStyle);
  if (!borderColor) return undefined;
  return {
    border: `2px ${borderStyle} ${borderColor}`,
  };
}

export function buildRank01Map(items) {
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

  // Keys added in order first: adding them in rank order is far slower on long lists.
  valid.forEach((v) => {
    out[v.key] = 0;
  });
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

function getSolveMs(solve) {
  if (!solve) return null;
  if (String(solve?.penalty || "").toUpperCase() === "DNF") return null;

  const t = Number(solve?.time);
  if (!Number.isFinite(t) || t < 0) return null;
  return t;
}

function getComparableSolveTime(solve) {
  if (!solve) return Number.POSITIVE_INFINITY;
  if (String(solve?.penalty || "").toUpperCase() === "DNF") return Number.POSITIVE_INFINITY;

  const t = Number(solve?.time);
  if (!Number.isFinite(t) || t < 0) return Number.POSITIVE_INFINITY;
  return t;
}

function getComparableSolveDate(solve) {
  const ts = new Date(solve?.datetime || "").getTime();
  if (!Number.isFinite(ts)) return 0;
  return ts;
}

// One shared formatter: toLocaleString builds a new one on every call.
const DATE_TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// Solves put on the page at a time; "Show more" adds this many again.
const SHOWN_SOLVES_STEP = 5000;

function formatDateTime(datetime) {
  if (!datetime) return "—";
  const d = new Date(datetime);
  if (!Number.isFinite(d.getTime())) return "—";

  return DATE_TIME_FORMAT.format(d);
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function solveToAverageValue(solve) {
  const penalty = String(solve?.penalty || "").toUpperCase();
  if (penalty === "DNF") return "DNF";

  const t = Number(solve?.time);
  if (!Number.isFinite(t) || t < 0) return "DNF";

  return t;
}

function getSolveKey(solve, fallbackIndex) {
  if (solve?.fullIndex != null) return `fi:${solve.fullIndex}`;
  if (solve?.datetime) return `dt:${solve.datetime}`;
  return `idx:${fallbackIndex}`;
}

function getSolveDisplayNumber(
  solve,
  fallbackNumber,
  preserveInputOrder = false,
  solveIndexOffset = null
) {
  const explicitDisplay = Number(solve?.sessionDisplayNumber ?? solve?.__displayNumber);
  if (Number.isFinite(explicitDisplay)) {
    return explicitDisplay;
  }
  const sessionIndex = Number(solve?.fullIndex);
  // The caller knows how many older solves sit before the loaded window, so
  // the real session number is recoverable from fullIndex.
  if (
    typeof solveIndexOffset === "number" &&
    Number.isFinite(solveIndexOffset) &&
    solve?.fullIndex != null &&
    Number.isFinite(sessionIndex)
  ) {
    return sessionIndex + solveIndexOffset + 1;
  }
  if (preserveInputOrder && Number.isFinite(sessionIndex)) {
    return sessionIndex + 1;
  }
  return fallbackNumber;
}

export function getPerfClassByRank01(rank01) {
  if (!isFinite(rank01)) return "";
  if (rank01 <= 0.2) return "fastest";
  if (rank01 <= 0.4) return "faster";
  if (rank01 <= 0.6) return "middle-fast";
  if (rank01 <= 0.8) return "slower";
  return "slowest";
}

const TimeTable = ({
  user,
  solves,
  deleteTime,
  addPost,
  applyPenalty,
  setSessions,
  sessionsList = [],
  currentEvent,
  currentSession,
  eventKey,
  practiceMode = false,
  seriesStyle = null,
  onSolveOpen = null,
  showToolbar = true,
  showBulkControls = true,
  initialDisplayMode = "items",
  initialSortBy = "date",
  initialSortDirection = "desc",
  initialItemRowSize = 12,
  initialTableLimit = "all",
  preserveInputOrder = false,
  highlightTrimmedSolves = false,
  showSolveAverages = true,
  enableStrictView = false,
  containerClassName = "",
  renderSolveFooter = null,
  solveIndexOffset = null,
  tagConfig,
  cubeModelOptions = [],
  discoveredTagOptions = {},
  tagColors = {},
  onTagColorsChange = null,
}) => {
  const [selectedSolve, setSelectedSolve] = useState(null);
  const resolvedProfileColor = user?.Color || user?.color || "#2EC4B6";
  const isAverageDetailEmbedded = String(containerClassName || "")
    .split(/\s+/)
    .includes("averageDetailEmbeddedTable");

  const [displayMode, setDisplayMode] = useState(initialDisplayMode);
  // Strict is a lens over either layout, never the default.
  const [strictView, setStrictView] = useState(false);
  const showStrict = enableStrictView && strictView;
  const [sortBy, setSortBy] = useState(initialSortBy);
  const [dateSortDirection, setDateSortDirection] = useState(
    initialSortBy === "date" ? initialSortDirection : DEFAULT_SORT_DIRECTION.date
  );
  const [timeSortDirection, setTimeSortDirection] = useState(
    initialSortBy === "time" ? initialSortDirection : DEFAULT_SORT_DIRECTION.time
  );
  const [itemRowSize, setItemRowSize] = useState(initialItemRowSize);
  const [tableLimit, setTableLimit] = useState(initialTableLimit);
  const [shownSolves, setShownSolves] = useState(SHOWN_SOLVES_STEP);

  // Each sort button remembers its own direction: clicking the inactive one
  // switches to it as it was left, clicking the active one flips it.
  const sortDirection = sortBy === "time" ? timeSortDirection : dateSortDirection;

  const handleSortToggle = (nextSortBy) => {
    if (sortBy !== nextSortBy) {
      setSortBy(nextSortBy);
      return;
    }
    const flip = (prev) => (prev === "asc" ? "desc" : "asc");
    if (nextSortBy === "time") setTimeSortDirection(flip);
    else setDateSortDirection(flip);
  };

  const selection = useSolveSelection();

  const loadedCount = Array.isArray(solves) ? solves.length : 0;
  const limitOptions = TABLE_LIMITS.filter((v) => v !== "all" && Number(v) < loadedCount);
  // A limit at or above what is loaded shows everything, so it reads as "All".
  const effectiveTableLimit =
    tableLimit !== "all" && Number(tableLimit) < loadedCount ? tableLimit : "all";

  const limitedSolves = useMemo(() => {
    const arr = Array.isArray(solves) ? solves : [];
    if (effectiveTableLimit === "all") return arr;
    const n = Math.max(1, Number(effectiveTableLimit || 0));
    return arr.slice(-n);
  }, [solves, effectiveTableLimit]);

  const showAverages = showSolveAverages && sortBy !== "time";

  const { settings } = useSettings();
  const homeTagVisibility = useMemo(
    () => getHomeTagVisibility(settings, eventKey || currentEvent, currentSession),
    [settings, eventKey, currentEvent, currentSession]
  );
  const getSolveRowTags = (solve) =>
    SHARED_TAG_FIELDS.map((field) => {
      const value = getSolveTagValue(solve, field);
      if (!value) return null;
      const explicit = homeTagVisibility[field];
      if (ALWAYS_SHOWN_TAG_FIELDS.has(field)) {
        if (explicit === false) return null;
      } else if (AUTOMATIC_TAG_FIELDS.has(field)) {
        if (explicit !== true) return null;
      } else if (explicit === false) {
        return null;
      }
      const display = field.startsWith("Alg_") || field.startsWith("Parity_")
        ? getAlgorithmTagDisplayValue(field, value) || value
        : value;
      return { field, value, display };
    }).filter(Boolean);
  const totalDisplayed = Array.isArray(limitedSolves) ? limitedSolves.length : 0;

  const timeRange = useMemo(() => {
    const numeric = (limitedSolves || []).map(getSolveMs).filter((v) => Number.isFinite(v));
    if (numeric.length === 0) return { min: null, max: null };

    return {
      min: minOf(numeric),
      max: maxOf(numeric),
    };
  }, [limitedSolves]);

  const averagesByKey = useMemo(() => {
    const ao5 = new Map();
    const ao12 = new Map();

    const chronological = Array.isArray(limitedSolves) ? limitedSolves : [];

    for (let i = 0; i < chronological.length; i++) {
      const solve = chronological[i];
      const key = getSolveKey(solve, i);

      if (i >= 4) {
        const slice = chronological.slice(i - 4, i + 1);
        try {
          const result = calculateAverage(slice.map(solveToAverageValue), true);
          ao5.set(key, result?.average ?? null);
        } catch {
          ao5.set(key, null);
        }
      } else {
        ao5.set(key, null);
      }

      if (i >= 11) {
        const slice = chronological.slice(i - 11, i + 1);
        try {
          const result = calculateAverage(slice.map(solveToAverageValue), true);
          ao12.set(key, result?.average ?? null);
        } catch {
          ao12.set(key, null);
        }
      } else {
        ao12.set(key, null);
      }
    }

    return { ao5, ao12 };
  }, [limitedSolves]);

  const sortedSolves = useMemo(() => {
    const arr = Array.isArray(limitedSolves) ? [...limitedSolves] : [];
    if (preserveInputOrder) return arr;

    const dir = sortDirection === "asc" ? 1 : -1;

    arr.sort((a, b) => {
      if (sortBy === "time") {
        const at = getComparableSolveTime(a);
        const bt = getComparableSolveTime(b);

        if (at !== bt) return (at - bt) * dir;

        const ad = getComparableSolveDate(a);
        const bd = getComparableSolveDate(b);
        return (ad - bd) * -1;
      }

      const ad = getComparableSolveDate(a);
      const bd = getComparableSolveDate(b);

      if (ad !== bd) return (ad - bd) * dir;

      const at = getComparableSolveTime(a);
      const bt = getComparableSolveTime(b);
      return at - bt;
    });

    return arr;
  }, [limitedSolves, preserveInputOrder, sortBy, sortDirection]);

  const bulkActions = useBulkSolveActions({
    user,
    solves: sortedSolves,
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

  const overallVisibleRankMap = useMemo(() => {
    return buildRank01Map(
      sortedSolves.map((solve, idx) => ({
        key: idx,
        time: getSolveMs(solve),
      }))
    );
  }, [sortedSolves]);

  const tableBestWorst = useMemo(() => {
    const comparable = sortedSolves.map((solve) => getComparableSolveTime(solve));
    const { minIndex, maxIndex } = getExtremeIndexes(comparable);
    return {
      bestIndex: minIndex,
      worstIndex: maxIndex,
    };
  }, [sortedSolves]);

  const tableRows = useMemo(() => {
    return sortedSolves.map((solve, index) => {
      const key = getSolveKey(solve, index);
      const fallbackNumber =
        sortBy === "date" && sortDirection === "desc"
          ? totalDisplayed - index
          : index + 1;
      return {
        ...solve,
        __ao5: showAverages ? averagesByKey.ao5.get(key) ?? null : null,
        __ao12: showAverages ? averagesByKey.ao12.get(key) ?? null : null,
        __displayNumber: getSolveDisplayNumber(
          solve,
          fallbackNumber,
          preserveInputOrder,
          solveIndexOffset
        ),
        __sortedIndex: index,
      };
    });
  }, [
    sortedSolves,
    showAverages,
    averagesByKey,
    sortBy,
    sortDirection,
    totalDisplayed,
    preserveInputOrder,
    solveIndexOffset,
  ]);

  const itemRows = useMemo(() => {
    const chunks = chunkArray(sortedSolves, itemRowSize);

    return chunks.map((chunk, rowIndex) => {
      let average = null;

      if (showAverages) {
        try {
          const result = calculateAverage(chunk.map(solveToAverageValue), true);
          average = result?.average ?? null;
        } catch {
          average = null;
        }
      }

      const solvesWithDisplay = chunk.map((solve, solveIndex) => {
        const flatIndex = rowIndex * itemRowSize + solveIndex;
        const fallbackNumber =
          sortBy === "date" && sortDirection === "desc"
            ? totalDisplayed - flatIndex
            : flatIndex + 1;

        return {
          ...solve,
          __displayNumber: getSolveDisplayNumber(
          solve,
          fallbackNumber,
          preserveInputOrder,
          solveIndexOffset
        ),
          __flatIndex: flatIndex,
        };
      });

      const rowRankMap =
        sortBy === "time"
          ? overallVisibleRankMap
          : buildRank01Map(
              solvesWithDisplay.map((solve, idx) => ({
                key: idx,
                time: getSolveMs(solve),
              }))
            );

      const { minIndex, maxIndex } = getExtremeIndexes(
        solvesWithDisplay.map((solve) => getSolveMs(solve))
      );

      return {
        rowIndex,
        average,
        rankMap: rowRankMap,
        bestIndex: minIndex,
        worstIndex: maxIndex,
        solves: solvesWithDisplay,
      };
    });
  }, [
    sortedSolves,
    itemRowSize,
    showAverages,
    sortBy,
    sortDirection,
    totalDisplayed,
    overallVisibleRankMap,
    preserveInputOrder,
    solveIndexOffset,
  ]);

  const hasMultipleItemRows = itemRows.length > 1;

  // Only the rows drawn are limited; ranks and averages cover every solve.
  const shownItemRows =
    sortedSolves.length > shownSolves ? itemRows.slice(0, Math.ceil(shownSolves / itemRowSize)) : itemRows;
  const shownTableRows = tableRows.length > shownSolves ? tableRows.slice(0, shownSolves) : tableRows;
  const unshownCount = strictView ? 0 : Math.max(0, sortedSolves.length - shownSolves);
  const showMoreSolves = unshownCount ? (
    <div className="time-table-show-more">
      <button
        type="button"
        className="time-table-toggle"
        onClick={() => setShownSolves((count) => count + SHOWN_SOLVES_STEP)}
      >
        Show {Math.min(SHOWN_SOLVES_STEP, unshownCount).toLocaleString()} more
      </button>
      <span>
        {shownSolves.toLocaleString()} of {sortedSolves.length.toLocaleString()} listed
      </span>
    </div>
  ) : null;

  // Mean of the per-row averages. Partial rows and DNF averages don't count,
  // so the figure is always a mean of like-sized averages.
  const rowAverageMean = useMemo(() => {
    if (!showAverages) return null;
    const values = itemRows
      .filter((row) => row.solves.length === itemRowSize)
      .map((row) => row.average)
      .filter((value) => typeof value === "number" && Number.isFinite(value));
    if (values.length < 2) return null;
    return {
      mean: values.reduce((sum, value) => sum + value, 0) / values.length,
      count: values.length,
    };
  }, [itemRows, itemRowSize, showAverages]);

  const handleSolvePrimaryAction = (solve) => {
    if (typeof onSolveOpen === "function") {
      onSolveOpen(solve);
      return;
    }
    setSelectedSolve({ ...solve, userID: user?.UserID });
  };

  // Strict blocks start at the oldest solve in view, so a 100-solve view is
  // exactly 20 Ao5s; chunks are labelled with the real session solve numbers.
  const limitedStartOffset = loadedCount - totalDisplayed;
  const strictDisplayNumberOf = (solve, chronoIndex) =>
    getSolveDisplayNumber(
      solve,
      limitedStartOffset + chronoIndex + 1,
      preserveInputOrder,
      solveIndexOffset
    );

  // One strict window as a Time Items row: its solves as tiles (dropped ones
  // dashed, colored best -> worst within the window) and its average tile.
  const renderStrictItemsRow = (row) => {
    const rankMap = buildRank01Map(
      row.solves.map((solve, idx) => ({ key: idx, time: getSolveMs(solve) }))
    );
    return (
      <div
        key={row.key}
        className={`timelist-row-wrap strict-items-row${row.inProgress ? " is-progress" : ""}${
          row.hit ? " is-hit" : ""
        }${row.miss ? " is-miss" : ""}${row.isBest ? " is-best" : ""}`}
      >
        <div className="timelist-row">
          {row.solves.map((solve, i) => {
            const perfClass = getPerfClassByRank01(rankMap[i]);
            const side = row.trimmedSide[i];
            return (
              <div key={i} className="timelist-row-cell-wrap">
                <button
                  type="button"
                  className={`timelist-row-cell TimeItem ${perfClass} ${
                    side === "low" ? "dashed-border-min" : ""
                  } ${side === "high" ? "dashed-border-max" : ""}`.trim()}
                  style={buildPerfBorderStyle(perfClass, seriesStyle, side ? "dashed" : "solid")}
                  onClick={() => handleSolvePrimaryAction(solve)}
                  title={formatDateTime(solve?.datetime)}
                >
                  {formatTime(solve?.time, false, solve?.penalty)}
                </button>
                <div className="timelist-row-cell-index">{row.displayNumbers[i]}</div>
              </div>
            );
          })}
          {Array.from({ length: Math.max(0, row.size - row.solves.length) }, (_, i) => (
            <div key={`pad-${i}`} className="timelist-row-cell-wrap" aria-hidden="true" />
          ))}
          <div
            className="timelist-row-average"
            style={{
              borderColor: resolvedProfileColor,
              boxShadow: `inset 0 0 0 1px ${resolvedProfileColor}33`,
            }}
          >
            <span className="timelist-row-average-label">{row.inProgress ? "PARTIAL" : "AVG"}</span>
            <span className="timelist-row-average-value">{row.averageLabel}</span>
          </div>
        </div>
      </div>
    );
  };

  const onSolveClick = (e, solve, solveIndex) => {
    const handledAsSelection = selection.handleSelectionClick(e, solveIndex);
    if (handledAsSelection) return;
    handleSolvePrimaryAction(solve);
  };

  const closeDetail = () => {
    setSelectedSolve(null);
  };

  return (
    <div className={`time-table-container ${containerClassName}`.trim()}>
      {showBulkControls && (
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
          applyBulkTags={bulkActions.applyBulkTags}
          applyBulkMove={bulkActions.applyBulkMove}
          applyBulkDelete={bulkActions.applyBulkDelete}
          applyBulkShare={bulkActions.applyBulkShare}
          enableShare={true}
          tagConfig={tagConfig}
          cubeModelOptions={cubeModelOptions}
          discoveredTagOptions={discoveredTagOptions}
          tagColors={tagColors}
          onTagColorsChange={onTagColorsChange}
          profileColor={resolvedProfileColor}
        />
      )}

      {showToolbar && (
      <div className="time-table-toolbar">
        <div className="time-table-toolbar-group">
          <button
            type="button"
            className={`time-table-toggle ${displayMode === "items" ? "active" : ""}`}
            onClick={() => setDisplayMode("items")}
          >
            Time Items
          </button>

          <button
            type="button"
            className={`time-table-toggle ${displayMode === "table" ? "active" : ""}`}
            onClick={() => setDisplayMode("table")}
          >
            Table
          </button>

        </div>

        {enableStrictView && (
          <div className="time-table-toolbar-group">
            <button
              type="button"
              className={`time-table-toggle time-table-strict-toggle ${showStrict ? "active" : ""}`}
              style={{ "--time-table-profile-color": resolvedProfileColor }}
              aria-pressed={showStrict}
              onClick={() => setStrictView((v) => !v)}
              title="Strict averages: non-overlapping 1-5, 6-10, ... with sub-X counts"
            >
              Strict
            </button>
          </div>
        )}

        <div className="time-table-toolbar-group">
          <button
            type="button"
            className={`time-table-toggle time-table-sort-toggle time-table-sort-date is-${dateSortDirection} ${
              sortBy === "date" ? "active" : ""
            }`}
            style={{ "--time-table-profile-color": resolvedProfileColor }}
            aria-pressed={sortBy === "date"}
            onClick={() => handleSortToggle("date")}
            aria-label={`Sort by date, ${dateSortDirection === "desc" ? "newest" : "oldest"} first`}
          >
            Date {dateSortDirection === "desc" ? "↓" : "↑"}
          </button>

          <button
            type="button"
            className={`time-table-toggle time-table-sort-toggle time-table-sort-time is-${timeSortDirection} ${
              sortBy === "time" ? "active" : ""
            }`}
            aria-pressed={sortBy === "time"}
            onClick={() => handleSortToggle("time")}
          >
            {timeSortDirection === "asc" ? "Best Time ↑" : "Worst Time ↓"}
          </button>
        </div>

        <div className="time-table-toolbar-group">
          <button
            type="button"
            className={`time-table-toggle ${effectiveTableLimit === "all" ? "active" : ""}`}
            onClick={() => setTableLimit("all")}
          >
            All {loadedCount.toLocaleString()}
          </button>

          {limitOptions.map((v) => (
            <button
              key={v}
              type="button"
              className={`time-table-toggle ${effectiveTableLimit === v ? "active" : ""}`}
              onClick={() => setTableLimit(v)}
            >
              Last {v}
            </button>
          ))}
        </div>

        {displayMode === "items" && !showStrict && (
          <div className="time-table-toolbar-group">
            <button
              type="button"
              className={`time-table-toggle ${itemRowSize === 5 ? "active" : ""}`}
              onClick={() => setItemRowSize(5)}
            >
              Rows of 5
            </button>

            <button
              type="button"
              className={`time-table-toggle ${itemRowSize === 12 ? "active" : ""}`}
              onClick={() => setItemRowSize(12)}
            >
              Rows of 12
            </button>
          </div>
        )}
      </div>
      )}

      {showStrict ? (
        <StrictAverageList
          layout={displayMode === "table" ? "table" : "items"}
          renderItemsRow={renderStrictItemsRow}
          solves={limitedSolves}
          displayNumberOf={strictDisplayNumberOf}
          eventKey={String(eventKey || currentEvent || "")}
          sortBy={sortBy}
          sortDirection={sortDirection}
          onSolveOpen={handleSolvePrimaryAction}
          profileColor={resolvedProfileColor}
        />
      ) : displayMode === "table" ? (
        <div className="time-items-view">
          {shownTableRows.map((solve, index) => {
            const ms = getSolveMs(solve);
            const tablePerfClass = getPerfClassByRank01(overallVisibleRankMap[index]);
            // In average-detail mode the dashed borders mark what the average threw
            // away, which for anything past an Ao12 is more than one solve per end.
            const trimmedSide = highlightTrimmedSolves ? solve?.__trimmedSide || null : null;
            const isBest = highlightTrimmedSolves
              ? trimmedSide === "low"
              : tableBestWorst.bestIndex === index;
            const isWorst = highlightTrimmedSolves
              ? trimmedSide === "high"
              : tableBestWorst.worstIndex === index;

            const selected = selection.isIndexSelected(index);
            const selectStyleInline = selected
              ? {
                  outline: "2px solid rgba(46,196,182,0.95)",
                  outlineOffset: "-2px",
                  boxShadow: "0 0 0 3px rgba(46,196,182,0.18)",
                }
              : null;
            const rowTags = typeof renderSolveFooter === "function" ? [] : getSolveRowTags(solve);
            return (
              <button
                type="button"
                key={`${solve?.datetime || "no-date"}-${solve?.fullIndex ?? index}-${index}`}
                className="time-items-row"
                style={selectStyleInline || undefined}
                data-bulk-select-item="true"
                onClick={(e) => onSolveClick(e, solve, index)}
                onMouseDown={(e) => {
                  if (e.shiftKey || e.ctrlKey || e.metaKey || selection.selectionCount > 0) {
                    e.preventDefault();
                  }
                }}
              >
                {isAverageDetailEmbedded && showAverages ? (
                  <div className="time-items-left-rail">
                    <div className="time-items-rank time-items-rank--detail">
                      <span className="time-items-rank-value">{solve.__displayNumber}</span>
                    </div>
                    {showAverages && (
                      <div className="time-items-averages time-items-averages--detail">
                        <div className="time-items-average-box time-items-average-box--detail">
                          <span className="time-items-average-label">Ao5</span>
                          <span className="time-items-average-value">
                            {solve.__ao5 != null ? formatTime(solve.__ao5) : "—"}
                          </span>
                        </div>

                        <div className="time-items-average-box time-items-average-box--detail">
                          <span className="time-items-average-label">Ao12</span>
                          <span className="time-items-average-value">
                            {solve.__ao12 != null ? formatTime(solve.__ao12) : "—"}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="time-items-rank">{solve.__displayNumber}</div>
                )}

                  <div className="time-items-main">
                    <div className="time-items-main-content">
                      <div className="time-items-topline">
                        <div className="time-items-time-wrap">
                          <TimeItem
                            ms={ms}
                            time={
                              ms == null ? formatTime(solve?.time, false, solve?.penalty) : undefined
                            }
                            penalty={solve?.penalty}
                            rangeMin={timeRange.min}
                            rangeMax={timeRange.max}
                            className={`time-items-time ${isBest ? "dashed-border-min" : ""} ${
                              isWorst ? "dashed-border-max" : ""
                            }`}
                            style={buildPerfBorderStyle(
                              tablePerfClass,
                              seriesStyle,
                              isBest || isWorst ? "dashed" : "solid"
                            )}
                            disablePerformanceClass={true}
                          />
                        </div>

                        <div className="time-items-meta">
                          <span className="time-items-date">
                            {formatDateTime(solve?.datetime)}
                          </span>
                          <span className="time-items-scramble">
                            {solve?.scramble || "—"}
                          </span>
                        </div>

                        {((!isAverageDetailEmbedded && showAverages) ||
                          typeof renderSolveFooter === "function" ||
                          rowTags.length > 0) && (
                          <div className="time-items-side">
                            {typeof renderSolveFooter === "function" ? (
                              <div className="time-items-footer">
                                {renderSolveFooter(solve, { displayMode: "table", index })}
                              </div>
                            ) : rowTags.length > 0 ? (
                              <div className="time-items-tags" aria-label="Tags for this solve">
                                {rowTags.map((tag) => (
                                  <span
                                    key={tag.field}
                                    className="tagHomeChip is-set time-items-tag-chip"
                                    style={getTagChipStyle(tag.field, tag.value, tagColors, resolvedProfileColor)}
                                    title={tag.value}
                                  >
                                    <span className="tagHomeChipValue">{tag.display}</span>
                                  </span>
                                ))}
                              </div>
                            ) : null}

                            {!isAverageDetailEmbedded && showAverages && (
                              <div className="time-items-averages">
                                <div className="time-items-average-box">
                                  <span className="time-items-average-label">Ao5</span>
                                  <span className="time-items-average-value">
                                    {solve.__ao5 != null ? formatTime(solve.__ao5) : "—"}
                                  </span>
                                </div>

                                <div className="time-items-average-box">
                                  <span className="time-items-average-label">Ao12</span>
                                  <span className="time-items-average-value">
                                    {solve.__ao12 != null ? formatTime(solve.__ao12) : "—"}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                    </div>
                  </div>
                </button>
              );
          })}
        </div>
      ) : (
        <div className={`timelist-rows-view timelist-rows-view--${itemRowSize}`}>
          {shownItemRows.map((row) => (
            <div className="timelist-row-wrap" key={`row-${row.rowIndex}`}>
              <div className="timelist-row">
                {row.solves.map((solve, solveIndex) => {
                  const perfKey = sortBy === "time" ? solve.__flatIndex : solveIndex;
                  const perfClass = getPerfClassByRank01(row.rankMap[perfKey]);
                  // Trim highlighting replaces the best/worst borders entirely: every
                  // discarded solve gets the dashed treatment, not just the extremes.
                  const trimmedSide = highlightTrimmedSolves ? solve?.__trimmedSide || null : null;
                  const isOverallBest =
                    !highlightTrimmedSolves &&
                    hasMultipleItemRows &&
                    tableBestWorst.bestIndex === solve.__flatIndex;
                  const isOverallWorst =
                    !highlightTrimmedSolves &&
                    hasMultipleItemRows &&
                    tableBestWorst.worstIndex === solve.__flatIndex;
                  const isRowBest = highlightTrimmedSolves
                    ? trimmedSide === "low"
                    : !isOverallBest && sortBy !== "time" && row.bestIndex === solveIndex;
                  const isRowWorst = highlightTrimmedSolves
                    ? trimmedSide === "high"
                    : !isOverallWorst && sortBy !== "time" && row.worstIndex === solveIndex;
                  const useOverallHighlight = hasMultipleItemRows && (isOverallBest || isOverallWorst);
                  const useRowBorder = isRowBest || isRowWorst;

                  const selected = selection.isIndexSelected(solve.__flatIndex);
                  const selectStyleInline = selected
                    ? {
                        outline: "2px solid rgba(46,196,182,0.95)",
                        outlineOffset: "-2px",
                        boxShadow: "0 0 0 3px rgba(46,196,182,0.18)",
                      }
                    : null;
                  const cellStyle = {
                    ...(buildPerfBorderStyle(
                      perfClass,
                      seriesStyle,
                      useRowBorder ? "dashed" : "solid"
                    ) || {}),
                    ...(selectStyleInline || {}),
                  };

                  return (
                    <div
                      key={`${solve?.datetime || "no-date"}-${solve?.fullIndex ?? solveIndex}-${solveIndex}`}
                      className="timelist-row-cell-wrap"
                    >
                      <button
                        type="button"
                        className={`timelist-row-cell TimeItem ${perfClass} ${
                          useOverallHighlight && isOverallBest
                            ? "overall-border-min dashed-border-min"
                            : ""
                        } ${
                          useOverallHighlight && isOverallWorst
                            ? "overall-border-max dashed-border-max"
                            : ""
                        } ${useRowBorder && isRowBest ? "dashed-border-min" : ""} ${
                          useRowBorder && isRowWorst ? "dashed-border-max" : ""
                        }`.trim()}
                        style={cellStyle}
                        data-bulk-select-item="true"
                        onClick={(e) => onSolveClick(e, solve, solve.__flatIndex)}
                        onMouseDown={(e) => {
                          if (e.shiftKey || e.ctrlKey || e.metaKey || selection.selectionCount > 0) {
                            e.preventDefault();
                          }
                        }}
                        title={formatDateTime(solve?.datetime)}
                      >
                        {formatTime(solve?.time, false, solve?.penalty)}
                      </button>

                      <div className="timelist-row-cell-index">
                        {solve.__displayNumber}
                      </div>

                      {typeof renderSolveFooter === "function" ? (
                        <div className="timelist-row-cell-footer">
                          {renderSolveFooter(solve, {
                            displayMode: "items",
                            index: solve.__flatIndex,
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {showAverages && (
                  <div
                    className="timelist-row-average"
                    style={{
                      borderColor: resolvedProfileColor,
                      
                      
                      boxShadow: `inset 0 0 0 1px ${resolvedProfileColor}33`,
                    }}
                  >
                    <span className="timelist-row-average-label">AVG</span>
                    <span className="timelist-row-average-value">
                      {row.average != null ? formatTime(row.average, true) : "DNF"}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}

          {rowAverageMean && (
            <div className="timelist-row-wrap">
              <div className="timelist-row timelist-row--summary">
                <div className="timelist-row-summary-label">
                  Average of {rowAverageMean.count} Ao{itemRowSize}s
                </div>
                <div
                  className="timelist-row-average"
                  style={{
                    borderColor: resolvedProfileColor,
                    boxShadow: `inset 0 0 0 1px ${resolvedProfileColor}33`,
                  }}
                >
                  <span className="timelist-row-average-label">AVG</span>
                  <span className="timelist-row-average-value">
                    {formatTime(rowAverageMean.mean, true)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {showMoreSolves}

      {!onSolveOpen && selectedSolve && (
        <Detail
          solve={selectedSolve}
          userID={user?.UserID}
          profileColor={user?.Color || user?.color || "#2EC4B6"}
          onClose={closeDetail}
          deleteTime={() => {
            const solveRef = selectedSolve?.solveRef || null;
            if (solveRef) deleteTime(solveRef);
          }}
          addPost={addPost}
          applyPenalty={applyPenalty}
          setSessions={setSessions}
        />
      )}
    </div>
  );
};

TimeTable.propTypes = {
  user: PropTypes.shape({
    UserID: PropTypes.string,
  }),
  solves: PropTypes.arrayOf(
    PropTypes.shape({
      time: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
      scramble: PropTypes.string,
      datetime: PropTypes.string,
      penalty: PropTypes.oneOfType([PropTypes.string, PropTypes.oneOf([null])]),
      fullIndex: PropTypes.number,
      tags: PropTypes.object,
      event: PropTypes.string,
      sessionID: PropTypes.string,
    })
  ).isRequired,
  deleteTime: PropTypes.func,
  addPost: PropTypes.func,
  applyPenalty: PropTypes.func,
  setSessions: PropTypes.func,
  sessionsList: PropTypes.array,
  currentEvent: PropTypes.string,
  currentSession: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  eventKey: PropTypes.string,
  practiceMode: PropTypes.bool,
  seriesStyle: PropTypes.shape({
    mode: PropTypes.string,
    primary: PropTypes.string,
    accent: PropTypes.string,
    stops: PropTypes.arrayOf(PropTypes.string),
  }),
  onSolveOpen: PropTypes.func,
  showToolbar: PropTypes.bool,
  showBulkControls: PropTypes.bool,
  initialDisplayMode: PropTypes.oneOf(["items", "table"]),
  enableStrictView: PropTypes.bool,
  initialSortBy: PropTypes.oneOf(["date", "time"]),
  initialSortDirection: PropTypes.oneOf(["asc", "desc"]),
  initialItemRowSize: PropTypes.oneOf([5, 12]),
  initialTableLimit: PropTypes.oneOf(TABLE_LIMITS),
  preserveInputOrder: PropTypes.bool,
  highlightTrimmedSolves: PropTypes.bool,
  showSolveAverages: PropTypes.bool,
  containerClassName: PropTypes.string,
  tagConfig: PropTypes.object,
  cubeModelOptions: PropTypes.array,
  discoveredTagOptions: PropTypes.object,
  tagColors: PropTypes.object,
  onTagColorsChange: PropTypes.func,
  renderSolveFooter: PropTypes.func,
  solveIndexOffset: PropTypes.number,
};

export default React.memo(TimeTable);
