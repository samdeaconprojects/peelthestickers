import React, { useMemo, useState } from "react";
import PropTypes from "prop-types";
import "./TimeTable.css";
import "./CompareTimeTable.css";
import { formatTime, calculateAverage } from "../TimeList/TimeUtils";

// Stat group A and B side by side: the Nth solve of A is paired with the Nth
// solve of B (in the current sort), one above the other, and only the faster
// of the pair gets its group's colored border.

const TABLE_LIMITS = ["12", "25", "50", "100", "250", "500", "1000"];
const DEFAULT_SORT_DIRECTION = { date: "desc", time: "asc" };

function comparableTime(solve) {
  if (!solve) return Number.POSITIVE_INFINITY;
  if (String(solve?.penalty || "").toUpperCase() === "DNF") return Number.POSITIVE_INFINITY;
  const t = Number(solve?.time);
  return Number.isFinite(t) && t >= 0 ? t : Number.POSITIVE_INFINITY;
}

function comparableDate(solve) {
  const ts = new Date(solve?.datetime || "").getTime();
  return Number.isFinite(ts) ? ts : 0;
}

function averageValue(solve) {
  const t = comparableTime(solve);
  return Number.isFinite(t) ? t : "DNF";
}

function comparableAverage(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

function safeAverage(solves) {
  if (!solves.length) return null;
  try {
    return calculateAverage(solves.map(averageValue), true)?.average ?? null;
  } catch {
    return null;
  }
}

function formatDateTime(datetime) {
  if (!datetime) return "—";
  const d = new Date(datetime);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function displayNumber(solve, fallback, offset) {
  const explicit = Number(solve?.sessionDisplayNumber ?? solve?.__displayNumber);
  if (Number.isFinite(explicit)) return explicit;
  const fullIndex = Number(solve?.fullIndex);
  if (typeof offset === "number" && Number.isFinite(offset) && solve?.fullIndex != null && Number.isFinite(fullIndex)) {
    return fullIndex + offset + 1;
  }
  return fallback;
}

// "a" / "b" for the faster side, "tie" when equal, null when there is nothing
// to compare (one side missing, or both DNF).
function pickWinner(aValue, bValue, hasA, hasB) {
  if (!hasA || !hasB) return null;
  if (!Number.isFinite(aValue) && !Number.isFinite(bValue)) return null;
  if (aValue === bValue) return "tie";
  return aValue < bValue ? "a" : "b";
}

function sideColor(style, fallback) {
  return style?.primary || fallback;
}

function prepareSide(solves, { limit, sortBy, sortDirection, offset }) {
  const all = Array.isArray(solves) ? solves : [];
  const limited = limit === "all" ? all : all.slice(-Math.max(1, Number(limit)));

  const ao5 = new Map();
  const ao12 = new Map();
  limited.forEach((solve, i) => {
    ao5.set(solve, i >= 4 ? safeAverage(limited.slice(i - 4, i + 1)) : null);
    ao12.set(solve, i >= 11 ? safeAverage(limited.slice(i - 11, i + 1)) : null);
  });

  const dir = sortDirection === "asc" ? 1 : -1;
  const sorted = [...limited].sort((a, b) => {
    if (sortBy === "time") {
      const at = comparableTime(a);
      const bt = comparableTime(b);
      if (at !== bt) return (at - bt) * dir;
      return comparableDate(b) - comparableDate(a);
    }
    const diff = comparableDate(a) - comparableDate(b);
    if (diff !== 0) return diff * dir;
    return comparableTime(a) - comparableTime(b);
  });

  const total = sorted.length;
  return sorted.map((solve, index) => ({
    solve,
    number: displayNumber(
      solve,
      sortBy === "date" && sortDirection === "desc" ? total - index : index + 1,
      offset
    ),
    ao5: sortBy === "time" ? null : ao5.get(solve) ?? null,
    ao12: sortBy === "time" ? null : ao12.get(solve) ?? null,
  }));
}

function winnerStyle(isWinner, color) {
  return isWinner ? { borderColor: color, "--compare-win-color": color } : undefined;
}

const CompareTimeTable = ({
  solvesA,
  solvesB,
  styleA = null,
  styleB = null,
  solveIndexOffsetA = null,
  solveIndexOffsetB = null,
  labelA = "",
  labelB = "",
  onSolveOpen = null,
}) => {
  const [displayMode, setDisplayMode] = useState("items");
  const [sortBy, setSortBy] = useState("date");
  const [dateSortDirection, setDateSortDirection] = useState(DEFAULT_SORT_DIRECTION.date);
  const [timeSortDirection, setTimeSortDirection] = useState(DEFAULT_SORT_DIRECTION.time);
  const [itemRowSize, setItemRowSize] = useState(12);
  const [tableLimit, setTableLimit] = useState("all");

  const sortDirection = sortBy === "time" ? timeSortDirection : dateSortDirection;
  const handleSortToggle = (next) => {
    if (sortBy !== next) {
      setSortBy(next);
      return;
    }
    const flip = (prev) => (prev === "asc" ? "desc" : "asc");
    if (next === "time") setTimeSortDirection(flip);
    else setDateSortDirection(flip);
  };

  const colorA = sideColor(styleA, "#2EC4B6");
  const colorB = sideColor(styleB, "#7c8cff");

  const countA = Array.isArray(solvesA) ? solvesA.length : 0;
  const countB = Array.isArray(solvesB) ? solvesB.length : 0;
  const pairCount = Math.max(countA, countB);
  const limitOptions = TABLE_LIMITS.filter((v) => Number(v) < pairCount);
  const effectiveLimit = tableLimit !== "all" && Number(tableLimit) < pairCount ? tableLimit : "all";
  const showAverages = sortBy !== "time";

  const pairs = useMemo(() => {
    const a = prepareSide(solvesA, {
      limit: effectiveLimit,
      sortBy,
      sortDirection,
      offset: solveIndexOffsetA,
    });
    const b = prepareSide(solvesB, {
      limit: effectiveLimit,
      sortBy,
      sortDirection,
      offset: solveIndexOffsetB,
    });
    const length = Math.max(a.length, b.length);
    const out = [];
    for (let i = 0; i < length; i++) {
      const left = a[i] || null;
      const right = b[i] || null;
      out.push({
        index: i,
        a: left,
        b: right,
        winner: pickWinner(comparableTime(left?.solve), comparableTime(right?.solve), !!left, !!right),
        ao5Winner: pickWinner(comparableAverage(left?.ao5), comparableAverage(right?.ao5), left?.ao5 != null, right?.ao5 != null),
        ao12Winner: pickWinner(
          comparableAverage(left?.ao12),
          comparableAverage(right?.ao12),
          left?.ao12 != null,
          right?.ao12 != null
        ),
      });
    }
    return out;
  }, [solvesA, solvesB, effectiveLimit, sortBy, sortDirection, solveIndexOffsetA, solveIndexOffsetB]);

  const itemRows = useMemo(() => {
    const rows = [];
    for (let i = 0; i < pairs.length; i += itemRowSize) {
      const chunk = pairs.slice(i, i + itemRowSize);
      const aSolves = chunk.map((p) => p.a?.solve).filter(Boolean);
      const bSolves = chunk.map((p) => p.b?.solve).filter(Boolean);
      const avgA = showAverages ? safeAverage(aSolves) : null;
      const avgB = showAverages ? safeAverage(bSolves) : null;
      rows.push({
        key: i,
        pairs: chunk,
        avgA,
        avgB,
        hasA: aSolves.length > 0,
        hasB: bSolves.length > 0,
        avgWinner: pickWinner(
          comparableAverage(avgA),
          comparableAverage(avgB),
          aSolves.length > 0,
          bSolves.length > 0
        ),
      });
    }
    return rows;
  }, [pairs, itemRowSize, showAverages]);

  const tally = useMemo(() => {
    let a = 0;
    let b = 0;
    let ties = 0;
    pairs.forEach((p) => {
      if (p.winner === "a") a += 1;
      else if (p.winner === "b") b += 1;
      else if (p.winner === "tie") ties += 1;
    });
    return { a, b, ties };
  }, [pairs]);

  const openSolve = (entry) => {
    if (entry?.solve && typeof onSolveOpen === "function") onSolveOpen(entry.solve);
  };

  const renderTimeButton = (entry, side, winner, extraClass = "") => {
    const isWinner = winner === side || winner === "tie";
    const color = side === "a" ? colorA : colorB;
    if (!entry) {
      return <div className={`compare-time compare-time--empty ${extraClass}`.trim()}>—</div>;
    }
    return (
      <button
        type="button"
        className={`compare-time ${isWinner ? "is-winner" : ""} ${extraClass}`.trim()}
        style={winnerStyle(isWinner, color)}
        onClick={() => openSolve(entry)}
        title={`${side === "a" ? `A${labelA ? ` · ${labelA}` : ""}` : `B${labelB ? ` · ${labelB}` : ""}`} · #${entry.number} · ${formatDateTime(entry.solve?.datetime)}`}
      >
        {formatTime(entry.solve?.time, false, entry.solve?.penalty)}
      </button>
    );
  };

  const renderAverageValue = (value, side, winner, has) => {
    const isWinner = winner === side || winner === "tie";
    const color = side === "a" ? colorA : colorB;
    return (
      <span
        className={`compare-avg-value ${isWinner ? "is-winner" : ""}`.trim()}
        style={winnerStyle(isWinner, color)}
      >
        {!has ? "—" : value != null ? formatTime(value, true) : "DNF"}
      </span>
    );
  };

  return (
    <div className="time-table-container compare-time-table">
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

        <div className="time-table-toolbar-group">
          <button
            type="button"
            className={`time-table-toggle time-table-sort-toggle time-table-sort-date is-${dateSortDirection} ${
              sortBy === "date" ? "active" : ""
            }`}
            aria-pressed={sortBy === "date"}
            onClick={() => handleSortToggle("date")}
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
            className={`time-table-toggle ${effectiveLimit === "all" ? "active" : ""}`}
            onClick={() => setTableLimit("all")}
          >
            All {pairCount.toLocaleString()}
          </button>
          {limitOptions.map((v) => (
            <button
              key={v}
              type="button"
              className={`time-table-toggle ${effectiveLimit === v ? "active" : ""}`}
              onClick={() => setTableLimit(v)}
            >
              Last {v}
            </button>
          ))}
        </div>

        {displayMode === "items" && (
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

      <div className="compare-legend">
        <span className="compare-legend-item">
          <span className="compare-legend-swatch" style={{ borderColor: colorA }} />
          A{labelA ? ` · ${labelA}` : ""} on top · {tally.a} won
        </span>
        <span className="compare-legend-item">
          <span className="compare-legend-swatch" style={{ borderColor: colorB }} />
          B{labelB ? ` · ${labelB}` : ""} below · {tally.b} won
        </span>
        {tally.ties > 0 && <span className="compare-legend-item">{tally.ties} tied</span>}
      </div>

      {displayMode === "table" ? (
        <div className="time-items-view compare-lines">
          {pairs.map((pair) => {
            const delta =
              pair.a && pair.b &&
              Number.isFinite(comparableTime(pair.a.solve)) &&
              Number.isFinite(comparableTime(pair.b.solve))
                ? comparableTime(pair.a.solve) - comparableTime(pair.b.solve)
                : null;
            return (
              <div className="time-items-row compare-line" key={`pair-${pair.index}`}>
                <div className="compare-line-ranks">
                  <span>{pair.a ? pair.a.number : "—"}</span>
                  <span>{pair.b ? pair.b.number : "—"}</span>
                </div>

                <div className="compare-line-times">
                  {renderTimeButton(pair.a, "a", pair.winner)}
                  {renderTimeButton(pair.b, "b", pair.winner)}
                </div>

                <div className="compare-line-meta">
                  {[pair.a, pair.b].map((entry, i) => (
                    <div className="compare-line-meta-row" key={i}>
                      <span className="time-items-date">{entry ? formatDateTime(entry.solve?.datetime) : "—"}</span>
                      <span className="time-items-scramble">{entry?.solve?.scramble || "—"}</span>
                    </div>
                  ))}
                </div>

                <div className="compare-line-side">
                  {delta != null && (
                    <span
                      className="compare-line-delta"
                      style={{ color: delta < 0 ? colorA : delta > 0 ? colorB : undefined }}
                    >
                      {delta === 0 ? "±0.00" : `${delta < 0 ? "A −" : "B −"}${formatTime(Math.abs(delta), true)}`}
                    </span>
                  )}
                  {showAverages && (
                    <div className="compare-line-averages">
                      <div className="compare-line-average">
                        <span className="time-items-average-label">Ao5</span>
                        {renderAverageValue(pair.a?.ao5, "a", pair.ao5Winner, !!pair.a)}
                        {renderAverageValue(pair.b?.ao5, "b", pair.ao5Winner, !!pair.b)}
                      </div>
                      <div className="compare-line-average">
                        <span className="time-items-average-label">Ao12</span>
                        {renderAverageValue(pair.a?.ao12, "a", pair.ao12Winner, !!pair.a)}
                        {renderAverageValue(pair.b?.ao12, "b", pair.ao12Winner, !!pair.b)}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`timelist-rows-view timelist-rows-view--${itemRowSize} compare-rows`}>
          {itemRows.map((row) => (
            <div className="timelist-row-wrap" key={`row-${row.key}`}>
              <div className="timelist-row">
                {row.pairs.map((pair) => (
                  <div className="timelist-row-cell-wrap compare-cell" key={`cell-${pair.index}`}>
                    {renderTimeButton(pair.a, "a", pair.winner, "compare-time--cell")}
                    {renderTimeButton(pair.b, "b", pair.winner, "compare-time--cell")}
                    <div className="timelist-row-cell-index">
                      {pair.a && pair.b && pair.a.number !== pair.b.number
                        ? `${pair.a.number} · ${pair.b.number}`
                        : (pair.a || pair.b)?.number}
                    </div>
                  </div>
                ))}

                {showAverages && (
                  <div className="compare-row-average">
                    <span className="timelist-row-average-label">AVG</span>
                    {renderAverageValue(row.avgA, "a", row.avgWinner, row.hasA)}
                    {renderAverageValue(row.avgB, "b", row.avgWinner, row.hasB)}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

CompareTimeTable.propTypes = {
  solvesA: PropTypes.array.isRequired,
  solvesB: PropTypes.array.isRequired,
  styleA: PropTypes.shape({ primary: PropTypes.string }),
  styleB: PropTypes.shape({ primary: PropTypes.string }),
  solveIndexOffsetA: PropTypes.number,
  solveIndexOffsetB: PropTypes.number,
  labelA: PropTypes.string,
  labelB: PropTypes.string,
  onSolveOpen: PropTypes.func,
};

export default CompareTimeTable;
