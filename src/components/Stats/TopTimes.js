import React, { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { calculateAverage, formatTime } from "../TimeList/TimeUtils";
import { getTimeCutoffs, getTopResults } from "../../services/getTopResults";
import { buildPerfBorderStyle, buildRank01Map, getPerfClassByRank01 } from "./TimeTable";
import "./TopTimes.css";

const KINDS = [
  { key: "single", label: "Single", size: 1 },
  { key: "mo3", label: "Mo3", size: 3 },
  { key: "ao5", label: "Ao5", size: 5 },
  { key: "ao12", label: "Ao12", size: 12 },
  { key: "ao25", label: "Ao25", size: 25 },
  { key: "ao50", label: "Ao50", size: 50 },
  { key: "ao100", label: "Ao100", size: 100 },
  { key: "ao1000", label: "Ao1000", size: 1000 },
];
const LIMIT_OPTIONS = [10, 25, 50, 100].map((key) => ({ key, label: `Top ${key}` }));
const SORTS = [
  { key: "fastest", label: "Fastest" },
  { key: "newest", label: "Newest" },
  { key: "oldest", label: "Oldest" },
];
const COLOR_MODES = [
  { key: "list", label: "This list", title: "Green to red among the times shown together" },
  { key: "overall", label: "All solves", title: "Compared with every solve in this session or event" },
];
const PREFS_KEY = "pts.topTimes.view.v1";

function readPrefs() {
  try {
    return JSON.parse(window.localStorage.getItem(PREFS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function savePrefs(prefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private browsing: the choice just lasts for this visit.
  }
}

const pickKey = (options, key) => (options.some((option) => option.key === key) ? key : options[0].key);

// Entries keep the place they earned by time, whatever order they are shown in.
function sortEntries(items, sortKey) {
  const ranked = items.map((entry, index) => ({ ...entry, rank: index + 1 }));
  if (sortKey === "fastest") return ranked;
  const direction = sortKey === "newest" ? -1 : 1;
  const at = (entry) => Date.parse(entry.endAt || "") || 0;
  return ranked.sort((a, b) => direction * (at(a) - at(b)) || a.rank - b.rank);
}

// Which fifth of all solves a time falls in, as a 0-1 rank.
function overallRank01(ms, cutoffs) {
  if (!cutoffs.length) return undefined;
  if (ms == null) return 1;
  const fifth = cutoffs.findIndex((cutoff) => ms <= cutoff);
  return (fifth < 0 ? cutoffs.length : fifth) / 5 + 0.1;
}

function formatDay(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || !Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatDays(entry) {
  const start = formatDay(entry.startAt);
  const end = formatDay(entry.endAt);
  return start === end || !start ? end : `${start} – ${end}`;
}

// Position -> "low" | "high" for the solves an average dropped.
function getDroppedSides(solves) {
  const { low = [], high = [] } =
    calculateAverage(solves.map((s) => (s.ms == null ? "DNF" : s.ms)), true)?.trimmedIndexes || {};
  return new Map([...low.map((i) => [i, "low"]), ...high.map((i) => [i, "high"])]);
}

function TimeTile({ ms, penalty = "", isAverage = false, rank01, side = null, keepColor = false, seriesStyle, title, busy, onClick }) {
  const perfClass = getPerfClassByRank01(rank01);
  // The usual dropped-solve classes force the average's best green and worst red.
  const droppedClass = { low: " dashed-border-min", high: " dashed-border-max" }[side] || "";
  return (
    <button
      type="button"
      className={`timelist-row-cell TimeItem ${perfClass}${side && keepColor ? " topTimesDropped" : droppedClass}`}
      style={buildPerfBorderStyle(perfClass, seriesStyle, side ? "dashed" : "solid")}
      title={title}
      aria-busy={busy}
      onClick={onClick}
    >
      {ms == null ? "DNF" : formatTime(ms, isAverage, penalty)}
    </button>
  );
}

function ToggleGroup({ label, showLabel = false, options, value, onChange }) {
  return (
    <div className="time-table-toolbar-group" role="group" aria-label={label}>
      {showLabel ? <span className="topTimesGroupLabel">{label}</span> : null}
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          className={`time-table-toggle ${option.key === value ? "active" : ""}`}
          aria-pressed={option.key === value}
          title={option.title}
          onClick={() => onChange(option.key)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// The fastest singles and averages of one event and session (or all its
// sessions), drawn as Time Items: a tile per time, or a row per short average.
function TopTimes({ userID, event, sessionID = "", seriesStyle, profileColor, refreshKey, onOpenResult }) {
  const [kindKey, setKindKey] = useState("single");
  const [limit, setLimit] = useState(10);
  const [overlap, setOverlap] = useState(false);
  const [sortKey, setSortKey] = useState(() => pickKey(SORTS, readPrefs().sort));
  const [colorMode, setColorMode] = useState(() => pickKey(COLOR_MODES, readPrefs().colors));
  const [cutoffState, setCutoffState] = useState({ scopeKey: "", cutoffs: [] });
  const [state, setState] = useState({ key: "", kind: KINDS[0], items: [], error: "" });
  const [opening, setOpening] = useState("");
  const [openError, setOpenError] = useState("");

  const kind = KINDS.find((k) => k.key === kindKey) || KINDS[0];
  const isAverage = kind.size > 1;
  const scopeKey = [userID, event, sessionID].join("|");
  const requestKey = [scopeKey, kindKey, limit, isAverage && overlap].join("|");

  useEffect(() => {
    if (!userID || !event) return undefined;
    let current = true;
    const base = { key: requestKey, scopeKey, kind };
    setOpenError("");
    getTopResults(userID, { event, sessionID, kind: kindKey, limit, overlap: isAverage && overlap })
      .then((items) => current && setState({ ...base, items, error: "" }))
      .catch((error) => {
        console.warn("Failed to load top times:", error);
        if (current) setState({ ...base, items: [], error: "Couldn't load top times. Try again." });
      });
    return () => {
      current = false;
    };
    // requestKey covers every request option.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, refreshKey]);

  useEffect(() => savePrefs({ sort: sortKey, colors: colorMode }), [sortKey, colorMode]);

  const colorByOverall = colorMode === "overall";
  useEffect(() => {
    if (!colorByOverall || !userID || !event) return undefined;
    let current = true;
    getTimeCutoffs(userID, { event, sessionID })
      .then((cutoffs) => current && setCutoffState({ scopeKey, cutoffs }))
      .catch((error) => {
        console.warn("Failed to load overall colors:", error);
        if (current) setOpenError("Couldn't load colors for all solves. Try again.");
      });
    return () => {
      current = false;
    };
  }, [colorByOverall, userID, event, sessionID, scopeKey, refreshKey]);

  const open = async (key, startSolveSK, openKind, rank) => {
    if (opening) return;
    setOpening(key);
    setOpenError("");
    try {
      const opened = await onOpenResult({ startSolveSK, kind: openKind, rank, event, sessionID });
      if (!opened) setOpenError("Couldn't open that one. Try again.");
    } finally {
      setOpening("");
    }
  };

  // Switching the list keeps the last one up, dimmed, until the new one arrives;
  // another event or session starts clean.
  const loading = state.key !== requestKey;
  const items = sortEntries(state.items, sortKey);
  const cutoffs = cutoffState.scopeKey === scopeKey ? cutoffState.cutoffs : [];
  // Uncolored until the cutoffs arrive, rather than flashing the other scheme.
  const buildRanks = (times) =>
    colorByOverall
      ? times.map((ms) => overallRank01(ms, cutoffs))
      : buildRank01Map(times.map((time, key) => ({ key, time })));
  const shownKind = state.kind;
  const shownIsAverage = shownKind.size > 1;

  let body;
  if (state.scopeKey !== scopeKey) {
    body = <div className="topTimesEmpty">Ranking your times…</div>;
  } else if (state.error) {
    body = <div className="topTimesEmpty">{state.error}</div>;
  } else if (!items.length) {
    body = (
      <div className="topTimesEmpty">
        {shownIsAverage ? `No ${shownKind.label} here yet.` : "No solves here yet."}
      </div>
    );
  } else if (items[0].solves) {
    body = (
      <div className={`timelist-rows-view timelist-rows-view--${shownKind.size} topTimesRows`}>
        {items.map((entry) => {
          const key = `${entry.startSolveSK}-${entry.rank}`;
          const rankMap = buildRanks(entry.solves.map((s) => s.ms));
          const sides = shownKind.key === "mo3" ? new Map() : getDroppedSides(entry.solves);
          return (
            <div className="timelist-row-wrap" key={key}>
              <div className="topTimesRank">{entry.rank}</div>
              <div className="timelist-row">
                {entry.solves.map((solve, i) => (
                  <div className="timelist-row-cell-wrap" key={i}>
                    <TimeTile
                      ms={solve.ms}
                      penalty={solve.penalty}
                      rank01={rankMap[i]}
                      side={sides.get(i)}
                      keepColor={colorByOverall}
                      seriesStyle={seriesStyle}
                      busy={opening === `${key}-${i}`}
                      onClick={() => open(`${key}-${i}`, solve.sk, KINDS[0], null)}
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="timelist-row-average topTimesAverage"
                  style={{ borderColor: profileColor, boxShadow: `inset 0 0 0 1px ${profileColor}33` }}
                  title={`Open this ${shownKind.label}`}
                  aria-busy={opening === key}
                  onClick={() => open(key, entry.startSolveSK, shownKind, entry.rank)}
                >
                  <span className="timelist-row-average-value">{formatTime(entry.ms, true)}</span>
                  <span className="topTimesDate">{formatDay(entry.endAt)}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  } else {
    const rankMap = buildRanks(items.map((entry) => entry.ms));
    body = (
      <div className="topTimesGrid">
        {items.map((entry, index) => {
          const key = `${entry.startSolveSK}-${entry.rank}`;
          return (
            <div className="timelist-row-cell-wrap" key={key}>
              <TimeTile
                ms={entry.ms}
                penalty={entry.penalty}
                isAverage={shownIsAverage}
                rank01={rankMap[index]}
                seriesStyle={seriesStyle}
                title={formatDays(entry)}
                busy={opening === key}
                onClick={() => open(key, entry.startSolveSK, shownKind, entry.rank)}
              />
              <div className="timelist-row-cell-index">
                <b>{entry.rank}</b> {formatDay(entry.endAt)}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="topTimes" style={{ "--time-table-profile-color": profileColor }}>
      <div className="topTimesHeader">
        <div className="topTimesTitle">Top times</div>
        <ToggleGroup label="Single or average" options={KINDS} value={kindKey} onChange={setKindKey} />
        <ToggleGroup label="How many to show" options={LIMIT_OPTIONS} value={limit} onChange={setLimit} />
        <ToggleGroup label="Sort" showLabel options={SORTS} value={sortKey} onChange={setSortKey} />
        <ToggleGroup label="Colors" showLabel options={COLOR_MODES} value={colorMode} onChange={setColorMode} />
        {isAverage ? (
          <label
            className="topTimesOverlap"
            title="Off: each solve counts in one average only. On: every rolling average, so one streak can appear many times."
          >
            <input type="checkbox" checked={overlap} onChange={(e) => setOverlap(e.target.checked)} />
            <span>Include overlapping</span>
          </label>
        ) : null}
      </div>
      {openError ? <div className="topTimesError">{openError}</div> : null}
      <div className={loading ? "topTimesBody is-loading" : "topTimesBody"} aria-busy={loading}>
        {body}
      </div>
    </div>
  );
}

TopTimes.propTypes = {
  userID: PropTypes.string,
  event: PropTypes.string,
  sessionID: PropTypes.string,
  seriesStyle: PropTypes.object,
  profileColor: PropTypes.string,
  refreshKey: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  onOpenResult: PropTypes.func.isRequired,
};

export default TopTimes;
