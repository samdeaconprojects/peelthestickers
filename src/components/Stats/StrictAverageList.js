import React, { useMemo, useState } from "react";
import { minOf } from "../../utils/arrayExtremes";
import PropTypes from "prop-types";
import { formatTime } from "../TimeList/TimeUtils";
import {
  buildStrictWindowList,
  countStrictWindowsUnder,
  getAdjustedSolveTime,
  pickSubThresholds,
} from "../../utils/strictAverageUtils";
import "./StrictAverageList.css";

// Strict (non-overlapping) averages: solves 1-5, 6-10, ... each counted once,
// so "how many sub-10 ao5s did I get" is a real number rather than a count of
// overlapping rolling windows.

const WINDOW_OPTIONS = [
  { key: "mo3", label: "Mo3", size: 3, kind: "mo3" },
  { key: "ao5", label: "Ao5", size: 5, kind: "ao" },
  { key: "ao12", label: "Ao12", size: 12, kind: "ao" },
];
const STORAGE_KEY = "pts.strictAverageList.v1";

function readStored() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStored(next) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable; the choice just won't persist.
  }
}

// "10", "9.5", "1:05", "1:05.25" -> ms. Anything else -> null.
export function parseThresholdInput(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const match = raw.match(/^(?:(\d+):)?(\d+(?:\.\d*)?)$/);
  if (!match) return null;
  const minutes = match[1] ? Number(match[1]) : 0;
  const seconds = Number(match[2]);
  const ms = Math.round((minutes * 60 + seconds) * 1000);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function formatThreshold(ms) {
  if (!Number.isFinite(ms)) return "";
  if (ms >= 60000) return formatTime(ms).replace(/\.00$/, "");
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(2)));
}

function solveLabel(solve) {
  const penalty = String(solve?.penalty ?? solve?.Penalty ?? "").toUpperCase();
  if (penalty === "DNF") return "DNF";
  const ms = getAdjustedSolveTime(solve);
  if (!Number.isFinite(ms)) return "DNF";
  return `${formatTime(ms)}${penalty === "+2" ? "+" : ""}`;
}

function solveDateLabel(solve) {
  const raw = solve?.datetime ?? solve?.DateTime;
  const date = raw ? new Date(raw) : null;
  if (!date || !Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function StrictAverageList({
  solves,
  displayNumberOf,
  eventKey,
  sortBy,
  sortDirection,
  onSolveOpen,
  profileColor,
  layout = "table",
  renderItemsRow = null,
}) {
  const [stored, setStored] = useState(readStored);
  const windowKey = WINDOW_OPTIONS.some((o) => o.key === stored.size) ? stored.size : "ao5";
  const option = WINDOW_OPTIONS.find((o) => o.key === windowKey);
  const thresholdKey = `${String(eventKey || "").toUpperCase() || "ALL"}:${windowKey}`;
  const savedThreshold = Number(stored.thresholds?.[thresholdKey]);
  const [draft, setDraft] = useState(null);
  const [onlyUnder, setOnlyUnder] = useState(false);

  const update = (patch) => {
    setStored((prev) => {
      const next = { ...prev, ...patch };
      writeStored(next);
      return next;
    });
  };

  const setThreshold = (ms) => {
    setDraft(null);
    setStored((prev) => {
      const thresholds = { ...(prev.thresholds || {}) };
      if (Number.isFinite(ms)) thresholds[thresholdKey] = ms;
      else delete thresholds[thresholdKey];
      const next = { ...prev, thresholds };
      writeStored(next);
      return next;
    });
  };

  const { windows, inProgress } = useMemo(
    () => buildStrictWindowList(solves, option.size, option.kind),
    [solves, option.size, option.kind]
  );

  const ladder = useMemo(() => pickSubThresholds(windows), [windows]);
  const threshold = Number.isFinite(savedThreshold) ? savedThreshold : null;
  const ladderMarks = useMemo(() => {
    const marks = new Set(ladder);
    if (threshold != null) marks.add(threshold);
    return [...marks].sort((a, b) => a - b);
  }, [ladder, threshold]);
  const ladderCounts = useMemo(() => countStrictWindowsUnder(windows, ladderMarks), [windows, ladderMarks]);

  const finiteValues = windows.map((w) => w.value).filter(Number.isFinite);
  const best = finiteValues.length ? minOf(finiteValues) : null;
  const mean = finiteValues.length
    ? finiteValues.reduce((sum, v) => sum + v, 0) / finiteValues.length
    : null;
  const dnfCount = windows.length - finiteValues.length;

  const rows = useMemo(() => {
    const list = windows.filter(
      (w) => !(onlyUnder && threshold != null) || (Number.isFinite(w.value) && w.value < threshold)
    );
    const dir = sortDirection === "asc" ? 1 : -1;
    if (sortBy === "time") {
      return [...list].sort((a, b) => {
        const av = Number.isFinite(a.value) ? a.value : Infinity;
        const bv = Number.isFinite(b.value) ? b.value : Infinity;
        if (av === bv) return b.startIndex - a.startIndex;
        if (!Number.isFinite(av)) return 1;
        if (!Number.isFinite(bv)) return -1;
        return (av - bv) * dir;
      });
    }
    return [...list].sort((a, b) => (a.startIndex - b.startIndex) * dir);
  }, [windows, onlyUnder, threshold, sortBy, sortDirection]);

  const rangeLabel = (startIndex, count) => {
    const first = displayNumberOf(solves[startIndex], startIndex);
    const last = displayNumberOf(solves[startIndex + count - 1], startIndex + count - 1);
    if (!Number.isFinite(first) || !Number.isFinite(last)) return "";
    return first === last ? `#${first}` : `#${first}–${last}`;
  };

  const showInProgressFirst = sortBy === "date" && sortDirection === "desc";
  const progressEntry =
    inProgress && !(onlyUnder && threshold != null) ? { ...inProgress, inProgress: true } : null;
  const entries = [
    ...(progressEntry && showInProgressFirst ? [progressEntry] : []),
    ...rows,
    ...(progressEntry && !showInProgressFirst ? [progressEntry] : []),
  ];

  const describe = (entry) => {
    const hit =
      !entry.inProgress && threshold != null && Number.isFinite(entry.value) && entry.value < threshold;
    return {
      key: `${entry.inProgress ? "p" : "w"}-${entry.startIndex}-${entry.solves.length}`,
      solves: entry.solves,
      displayNumbers: entry.solves.map((solve, i) =>
        displayNumberOf(solve, entry.startIndex + i)
      ),
      trimmedSide: entry.trimmedSide || {},
      averageLabel: entry.inProgress
        ? `${entry.solves.length}/${option.size}`
        : entry.isDnf
        ? "DNF"
        : formatTime(entry.value, true),
      inProgress: Boolean(entry.inProgress),
      hit,
      miss: !entry.inProgress && threshold != null && !hit,
      isBest: !entry.inProgress && best != null && entry.value === best,
      size: option.size,
    };
  };

  const renderTableRow = (entry) => {
    const row = describe(entry);
    return (
      <div
        key={row.key}
        className={`strict-avg-row${row.inProgress ? " strict-avg-row--progress" : ""}${
          row.hit ? " is-hit" : ""
        }${row.isBest ? " is-best" : ""}`}
      >
        <div className="strict-avg-range">{rangeLabel(entry.startIndex, entry.solves.length)}</div>
        <div className="strict-avg-value">{row.averageLabel}</div>
        <div className="strict-avg-solves">
          {entry.solves.map((solve, i) => (
            <button
              key={i}
              type="button"
              className={`strict-avg-solve${row.trimmedSide[i] ? " is-trimmed" : ""}`}
              onClick={() => onSolveOpen(solve)}
            >
              {row.trimmedSide[i] ? `(${solveLabel(solve)})` : solveLabel(solve)}
            </button>
          ))}
        </div>
        <div className="strict-avg-date">
          {row.inProgress ? `partial · not a full ${option.label}` : solveDateLabel(entry.solves[entry.solves.length - 1])}
        </div>
      </div>
    );
  };

  const useItems = layout === "items" && typeof renderItemsRow === "function";

  const thresholdInputValue = draft != null ? draft : threshold != null ? formatThreshold(threshold) : "";

  return (
    <div className="strict-avg" style={{ "--strict-avg-accent": profileColor || "#2EC4B6" }}>
      <div className="strict-avg-controls">
        <div className="strict-avg-segmented" role="group" aria-label="Strict window size">
          {WINDOW_OPTIONS.map((o) => (
            <button
              key={o.key}
              type="button"
              className={o.key === windowKey ? "is-active" : ""}
              aria-pressed={o.key === windowKey}
              onClick={() => update({ size: o.key })}
            >
              {o.label}
            </button>
          ))}
        </div>

        <label className="strict-avg-threshold">
          <span>Sub</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder={ladder[0] != null ? formatThreshold(ladder[0]) : "10"}
            value={thresholdInputValue}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft == null) return;
              setThreshold(parseThresholdInput(draft));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                setDraft(null);
                e.currentTarget.blur();
              }
            }}
            aria-label="Sub-X threshold, in seconds or m:ss"
          />
        </label>

        {threshold != null ? (
          <label className="strict-avg-only">
            <input
              type="checkbox"
              checked={onlyUnder}
              onChange={(e) => setOnlyUnder(e.target.checked)}
            />
            <span>Only sub-{formatThreshold(threshold)}</span>
          </label>
        ) : null}

        <div className="strict-avg-summary">
          <span className="strict-avg-stat">
            <b>{windows.length.toLocaleString()}</b> strict {option.label}
            {windows.length === 1 ? "" : "s"}
          </span>
          {best != null ? (
            <span className="strict-avg-stat">
              best <b>{formatTime(best, true)}</b>
            </span>
          ) : null}
          {mean != null ? (
            <span className="strict-avg-stat">
              mean <b>{formatTime(mean, true)}</b>
            </span>
          ) : null}
          {dnfCount > 0 ? (
            <span className="strict-avg-stat">
              DNF <b>{dnfCount}</b>
            </span>
          ) : null}
          {ladderCounts.length ? <span className="strict-avg-divider" aria-hidden="true" /> : null}
          {ladderCounts.map(({ threshold: mark, count }) => {
            const active = mark === threshold;
            return (
              <button
                key={mark}
                type="button"
                className={`strict-avg-stat strict-avg-sub${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => setThreshold(active ? null : mark)}
                title={`${count} of ${windows.length} strict ${option.label}s under ${formatThreshold(mark)}${
                  active ? " (click to clear)" : " (click to highlight)"
                }`}
              >
                sub-{formatThreshold(mark)} <b>{count.toLocaleString()}</b>
                {active && windows.length ? (
                  <span className="strict-avg-sub-pct">
                    {Math.round((count / windows.length) * 100)}%
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="strict-avg-empty">
          {windows.length === 0
            ? `Not enough solves for a strict ${option.label} yet.`
            : "No strict averages under that mark."}
        </div>
      ) : useItems ? (
        <div
          className={`timelist-rows-view timelist-rows-view--${option.size} strict-avg-items${
            threshold != null ? " has-threshold" : ""
          }`}
        >
          {entries.map((entry) => renderItemsRow(describe(entry)))}
        </div>
      ) : (
        <div className="strict-avg-list">{entries.map(renderTableRow)}</div>
      )}
    </div>
  );
}

StrictAverageList.propTypes = {
  solves: PropTypes.array.isRequired,
  displayNumberOf: PropTypes.func.isRequired,
  eventKey: PropTypes.string,
  sortBy: PropTypes.string,
  sortDirection: PropTypes.string,
  onSolveOpen: PropTypes.func.isRequired,
  profileColor: PropTypes.string,
  layout: PropTypes.oneOf(["items", "table"]),
  renderItemsRow: PropTypes.func,
};

export default StrictAverageList;
