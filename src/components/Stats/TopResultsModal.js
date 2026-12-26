import React, { useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import StatFocusModal from "./StatFocusModal";
import { calculateAverage, formatTime } from "../TimeList/TimeUtils";
import { getTopResults } from "../../services/getTopResults";
import "./TopResultsModal.css";

export const TOP_RESULT_KINDS = [
  { key: "single", label: "Single", size: 1 },
  { key: "mo3", label: "Mo3", size: 3 },
  { key: "ao5", label: "Ao5", size: 5 },
  { key: "ao12", label: "Ao12", size: 12 },
  { key: "ao25", label: "Ao25", size: 25 },
  { key: "ao50", label: "Ao50", size: 50 },
  { key: "ao100", label: "Ao100", size: 100 },
  { key: "ao1000", label: "Ao1000", size: 1000 },
];
const LIMITS = [10, 25, 50, 100];

// Main when the event has one; otherwise every session.
function defaultSessionFor(sessionsList, event) {
  const hasMain = (sessionsList || []).some(
    (s) => String(s?.Event || "").toUpperCase() === event && String(s?.SessionID || "main") === "main"
  );
  return hasMain ? "main" : "";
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

// "(8.12)  9.45  9.80+ ...", with the solves the average dropped in brackets.
function describeSolves(solves, trims) {
  if (!Array.isArray(solves)) return [];
  const { low = [], high = [] } = trims
    ? calculateAverage(solves.map((s) => (s.ms == null ? "DNF" : s.ms)), true)?.trimmedIndexes || {}
    : {};
  const dropped = new Set([...low, ...high]);
  return solves.map((solve, i) => {
    const text = solve.ms == null ? "DNF" : formatTime(solve.ms, false, solve.penalty);
    return { text: dropped.has(i) ? `(${text})` : text, dropped: dropped.has(i) };
  });
}

function TopResultsModal({
  isOpen,
  onClose,
  userID,
  events,
  initialEvent,
  sessionsList,
  profileColor,
  refreshKey,
  onOpenResult,
}) {
  const [event, setEvent] = useState("");
  const [sessionID, setSessionID] = useState("");
  const [kindKey, setKindKey] = useState("single");
  const [limit, setLimit] = useState(25);
  const [overlap, setOverlap] = useState(false);
  const [state, setState] = useState({ key: "", items: [], error: "" });
  const [opening, setOpening] = useState(-1);
  const [openError, setOpenError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setEvent(initialEvent);
    setSessionID(defaultSessionFor(sessionsList, initialEvent));
    // Only on open: a session list refresh must not undo the user's pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialEvent]);

  const kind = TOP_RESULT_KINDS.find((k) => k.key === kindKey) || TOP_RESULT_KINDS[0];
  const isAverage = kind.size > 1;
  const requestKey = [userID, event, sessionID, kindKey, limit, isAverage && overlap].join("|");

  useEffect(() => {
    if (!isOpen || !userID || !event) return undefined;
    let current = true;
    setOpenError("");
    getTopResults(userID, { event, sessionID, kind: kindKey, limit, overlap: isAverage && overlap })
      .then((items) => current && setState({ key: requestKey, items, error: "" }))
      .catch((error) => {
        console.warn("Failed to load top results:", error);
        if (current) setState({ key: requestKey, items: [], error: "Couldn't load these times. Try again." });
      });
    return () => {
      current = false;
    };
    // requestKey covers every request option.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, requestKey, refreshKey]);

  const sessions = useMemo(
    () =>
      (sessionsList || [])
        .filter((s) => String(s?.Event || "").toUpperCase() === event)
        .map((s) => ({
          id: String(s?.SessionID || "main"),
          name: String(s?.SessionName || s?.SessionID || "Main"),
        })),
    [sessionsList, event]
  );
  const sessionNames = useMemo(() => new Map(sessions.map((s) => [s.id, s.name])), [sessions]);

  const loading = state.key !== requestKey;

  const openEntry = async (entry, index) => {
    if (opening >= 0) return;
    setOpening(index);
    setOpenError("");
    try {
      const opened = await onOpenResult({ entry, rank: index + 1, kind, event, sessionID });
      if (!opened) setOpenError("Couldn't open that one. Try again.");
    } finally {
      setOpening(-1);
    }
  };

  let body;
  if (loading) {
    body = <div className="topResultsEmpty">Ranking your times…</div>;
  } else if (state.error) {
    body = <div className="topResultsEmpty">{state.error}</div>;
  } else if (!state.items.length) {
    body = (
      <div className="topResultsEmpty">
        {isAverage ? `No ${kind.label} here yet.` : "No solves here yet."}
      </div>
    );
  } else {
    body = (
      <ol className="topResultsList">
        {state.items.map((entry, index) => (
          <li key={`${entry.startSolveSK}-${index}`}>
            <button
              type="button"
              className="topResultsRow"
              onClick={() => openEntry(entry, index)}
              aria-busy={opening === index}
            >
              <span className="topResultsRank">{index + 1}</span>
              <span className="topResultsValue">{formatTime(entry.ms, isAverage, entry.penalty)}</span>
              <span className="topResultsSolves">
                {describeSolves(entry.solves, kind.key !== "mo3").map((solve, i) => (
                  <span key={i} className={solve.dropped ? "is-dropped" : ""}>
                    {solve.text}
                  </span>
                ))}
              </span>
              <span className="topResultsMeta">
                {!isAverage && !sessionID && sessions.length > 1 ? (
                  <span>{sessionNames.get(entry.sessionID) || entry.sessionID}</span>
                ) : null}
                <span>{formatDays(entry)}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <StatFocusModal
      isOpen={isOpen}
      title="Top times"
      subtitle="Fastest singles and averages"
      modalClassName="statFocusModal--topResults"
      bodyClassName="statFocusBody--topResults"
      onClose={onClose}
      actionButtons={[{ key: "close", label: "Close", onClick: onClose }]}
      actionMessage={openError}
      optionsContent={
        <div className="topResultsControls" style={{ "--top-results-accent": profileColor }}>
          <select
            value={event}
            onChange={(e) => {
              setEvent(e.target.value);
              setSessionID(defaultSessionFor(sessionsList, e.target.value));
            }}
            aria-label="Event"
          >
            {events.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {sessions.length > 1 ? (
            <select value={sessionID} onChange={(e) => setSessionID(e.target.value)} aria-label="Session">
              <option value="">All sessions</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          ) : null}
          <div className="topResultsSegmented" role="group" aria-label="Single or average">
            {TOP_RESULT_KINDS.map((option) => (
              <button
                key={option.key}
                type="button"
                className={option.key === kindKey ? "is-active" : ""}
                aria-pressed={option.key === kindKey}
                onClick={() => setKindKey(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="topResultsSegmented" role="group" aria-label="How many to list">
            {LIMITS.map((value) => (
              <button
                key={value}
                type="button"
                className={value === limit ? "is-active" : ""}
                aria-pressed={value === limit}
                onClick={() => setLimit(value)}
              >
                Top {value}
              </button>
            ))}
          </div>
          {isAverage ? (
            <label
              className="topResultsOverlap"
              title="Off: each solve counts in one average only. On: every rolling average, so one streak can appear many times."
            >
              <input type="checkbox" checked={overlap} onChange={(e) => setOverlap(e.target.checked)} />
              <span>Include overlapping</span>
            </label>
          ) : null}
        </div>
      }
    >
      {body}
    </StatFocusModal>
  );
}

TopResultsModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  userID: PropTypes.string,
  events: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string })).isRequired,
  initialEvent: PropTypes.string,
  sessionsList: PropTypes.array,
  profileColor: PropTypes.string,
  refreshKey: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  onOpenResult: PropTypes.func.isRequired,
};

export default TopResultsModal;
