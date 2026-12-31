import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./ImportSolvesModal.css";
import { formatTime } from "../TimeList/TimeUtils";
import { DEFAULT_EVENTS, getRelayEventName, isRelayEventId } from "../../defaultEvents";
import { EVENT_KEYBINDING_LABELS } from "../../utils/keybindings";
import { getCubeModelOptionsForEvent, getSharedTagFieldMeta, getTagCatalogOptionsForEvent } from "../TagBar/tagUtils";
import { createImportReader } from "../../services/importReader";
import { getImportAllowance } from "../../services/importJobs";
import {
  MAIN,
  defaultChoice,
  estimateImportSeconds,
  formatImportDuration,
  importFormatLabel,
  matchSession,
  ownDestination,
  sessionsForImport,
  withEvent,
} from "../../utils/importPlan";
import ImportTagPicker from "./ImportTagPicker";

const fmt = (n) => Number(n || 0).toLocaleString();
const solvesText = (n) => `${fmt(n)} solve${n === 1 ? "" : "s"}`;
const eventLabel = (event) => getRelayEventName(event) || EVENT_KEYBINDING_LABELS[event] || event;

const monthOf = (ms) => new Date(ms).toLocaleDateString(undefined, { month: "short", year: "numeric" });
const datesText = ({ first, last }) => {
  if (first === null) return "no dates";
  const from = monthOf(first);
  const to = monthOf(last);
  return from === to ? from : `${from} – ${to}`;
};

const NO_FIELDS = [];
const CUBE_ONLY = ["CubeModel"];

/**
 * Import in one screen: choose a file or paste, then see a row for each session found in it with
 * the puzzle, session and tags its solves will get. Formats are worked out from the content:
 * csTimer's full export, its one-session CSV and its session text, PTS exports, JSON lists,
 * spreadsheets, and plain lists of times.
 *
 * onImport({ reader, plan, format }) uploads it; the modal stays up, `busy`, until that settles.
 */
export default function ImportSolvesModal({
  userID,
  event,
  sessionsList = [],
  eventOptions = [],
  tagConfig,
  tagCatalog,
  onClose,
  onImport,
  busy = false,
  progress = null,
}) {
  const [reading, setReading] = useState(null); // null, or the share of the file read so far
  const [error, setError] = useState("");
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [loaded, setLoaded] = useState(null); // { name, format, total, sources }
  const [choices, setChoices] = useState({});
  const [allTags, setAllTags] = useState({});
  const [tagsOpenFor, setTagsOpenFor] = useState("");
  const [allowance, setAllowance] = useState(null);

  const readerRef = useRef(null);
  const getReader = () => (readerRef.current ||= createImportReader());
  useEffect(
    () => () => {
      readerRef.current?.close();
      readerRef.current = null;
    },
    []
  );

  useEffect(() => {
    let live = true;
    // Only for the warning below; the server is what enforces it.
    getImportAllowance(userID).then((next) => live && setAllowance(next)).catch(() => {});
    return () => {
      live = false;
    };
  }, [userID]);

  // Leaving mid-upload would lose it; once it's queued the page can go.
  useEffect(() => {
    if (!busy) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const events = useMemo(() => {
    const known = [...DEFAULT_EVENTS, ...eventOptions, event, ...(loaded?.sources || []).map((s) => s.event)];
    return Array.from(new Set(known.map((ev) => String(ev || "").toUpperCase()).filter(Boolean)));
  }, [eventOptions, event, loaded]);
  const knownEvents = useMemo(
    () => new Set([...DEFAULT_EVENTS, ...eventOptions, event].map((ev) => String(ev || "").toUpperCase())),
    [eventOptions, event]
  );

  const optionsFor = useCallback(
    (field, forEvent) => {
      const configured =
        field === "CubeModel"
          ? getCubeModelOptionsForEvent(tagConfig, forEvent)
          : getSharedTagFieldMeta(tagConfig).find((item) => item.field === field)?.options || [];
      const used = getTagCatalogOptionsForEvent(tagCatalog, forEvent)[field] || [];
      return Array.from(new Set([...configured, ...used]));
    },
    [tagConfig, tagCatalog]
  );

  const read = async (source, name) => {
    setError("");
    setReading(0);
    try {
      const result = await getReader().load(source, ({ done, total }) => setReading(done / Math.max(1, total)));
      setChoices(Object.fromEntries(result.sources.map((s) => [s.key, defaultChoice(s, event)])));
      setAllTags({});
      setTagsOpenFor("");
      setLoaded({ name, ...result });
    } catch (err) {
      setError(err?.message || "Couldn't read this file.");
    } finally {
      setReading(null);
    }
  };

  const readFile = (file) => {
    if (file) read({ file }, file.name);
  };

  const startOver = () => {
    setLoaded(null);
    setError("");
    setPasted("");
    setPasting(false);
  };

  const setChoice = (key, next) => setChoices((prev) => ({ ...prev, [key]: { ...prev[key], ...next } }));

  /* ------------------------------ WHAT WILL HAPPEN ------------------------------ */

  const rows = useMemo(
    () =>
      (loaded?.sources || []).map((source) => {
        const choice = choices[source.key];
        const sessions = sessionsForImport(sessionsList, choice.event);
        return { source, choice, sessions, session: matchSession(choice.destination, sessions) };
      }),
    [loaded, choices, sessionsList]
  );
  const active = rows.filter((row) => !row.choice.skip);
  const total = active.reduce((sum, row) => sum + row.source.count, 0);
  const activeEvents = Array.from(new Set(active.map((row) => row.choice.event)));
  const nameOf = (row) => row.session?.name || row.choice.destination.name?.trim() || "";
  const targets = new Set(active.map((row) => `${row.choice.event}|${row.session?.sessionID || nameOf(row).toLowerCase()}`));
  const unnamed = active.some((row) => !nameOf(row));
  const undated = active.reduce((sum, row) => sum + row.source.undated, 0);
  const newEvents = activeEvents.filter((ev) => !knownEvents.has(ev) && !isRelayEventId(ev));
  const seconds = estimateImportSeconds(
    active.map((row) => ({ count: row.source.count, tags: { ...allTags, ...row.choice.tags } }))
  );
  const left = allowance ? Math.max(0, allowance.limit - allowance.used) : Infinity;
  const overLimit = !!allowance && total > allowance.limit;

  const canKeepOwn = rows.some((row) => row.source.name);
  const allMain = active.length > 0 && active.every((row) => row.session?.sessionID === "main");
  const allOwn =
    active.length > 0 &&
    active.every((row) => {
      const own = matchSession(ownDestination(row.source, row.choice.event), row.sessions);
      return own ? own === row.session : !row.session && nameOf(row) === row.source.name;
    });
  const sendAll = (destinationFor) =>
    setChoices((prev) =>
      Object.fromEntries(
        rows.map(({ source }) => [source.key, { ...prev[source.key], destination: destinationFor(source, prev[source.key].event) }])
      )
    );

  const start = async () => {
    setError("");
    try {
      await onImport({ reader: getReader(), format: loaded.format, plan: { choices, tags: allTags } });
    } catch (err) {
      setError(err?.message || "The import didn't start. Try again.");
    }
  };

  const chooseSession = (row, value) => {
    if (value === "new") setChoice(row.source.key, { destination: { name: "", typed: true } });
    else if (value === "own") setChoice(row.source.key, { destination: ownDestination(row.source, row.choice.event) });
    else setChoice(row.source.key, { destination: value === "main" ? MAIN : { sessionID: value.slice(3) } });
  };
  const sessionValue = ({ choice, session }) => {
    if (choice.destination.typed) return "new";
    if (session) return session.sessionID === "main" ? "main" : `id:${session.sessionID}`;
    return "own";
  };

  const locked = busy || reading !== null;
  const single = rows.length === 1;

  return (
    <div
      className="importPopup"
      onClick={(e) => {
        // A click beside the window closes it, but not once there's something to lose.
        if (e.target === e.currentTarget && !loaded && !pasted && !locked) onClose?.();
      }}
    >
      <div className="importPopupContent" role="dialog" aria-modal="true" aria-label="Import solves">
        <button type="button" className="importClose" onClick={onClose} disabled={busy} aria-label="Close">×</button>
        <div className="importTitle">Import solves</div>

        {!loaded ? (
          <>
            <div
              className={`importDrop ${dragging ? "is-dragging" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!locked) readFile(e.dataTransfer.files?.[0]);
              }}
            >
              {reading === null ? (
                <>
                  <label className="importPrimary">
                    <input
                      type="file"
                      accept=".json,.txt,.csv,.tsv,text/plain,application/json,text/csv"
                      onChange={(e) => {
                        readFile(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                    Choose a file
                  </label>
                  <div className="importHint">or drop it here. You'll pick where the solves go next.</div>
                </>
              ) : (
                <div className="importProgress" role="status">
                  <div>Reading solves… {Math.round(reading * 100)}%</div>
                  <div className="importProgressTrack"><div style={{ width: `${reading * 100}%` }} /></div>
                </div>
              )}
            </div>

            <dl className="importHelp">
              <dt>All of csTimer</dt>
              <dd>Click Export, then Export to file. The file has every session, and you choose which ones to bring.</dd>
              <dt>One csTimer session</dt>
              <dd>Click Session above the times to open the Session Manager, then pick Export CSV from that session's “…” menu.</dd>
              <dt>Anything else</dt>
              <dd>A PTS export, a spreadsheet saved as CSV with a “time” column, or a list of times.</dd>
            </dl>

            {pasting ? (
              <>
                <textarea
                  className="importTextarea"
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder={"9.31\n11.52+ | R U R' U' | lockup\nDNF(10.04)"}
                  aria-label="Pasted solves"
                  disabled={locked}
                />
                <button
                  type="button"
                  className="importSecondary"
                  disabled={locked || !pasted.trim()}
                  onClick={() => read({ text: pasted }, "Pasted text")}
                >
                  Read pasted text
                </button>
              </>
            ) : (
              <button type="button" className="importLink" onClick={() => setPasting(true)} disabled={locked}>
                Paste text instead
              </button>
            )}
          </>
        ) : (
          <>
            <div className="importFile">
              <div>
                <b>{importFormatLabel(loaded.format)}</b>
                <span className="importHint">
                  {" "}{loaded.name} · {solvesText(loaded.total)}
                  {single ? "" : ` in ${loaded.sources.length} sessions`}
                </span>
              </div>
              <button type="button" className="importLink" onClick={startOver} disabled={locked}>Choose another</button>
            </div>

            <div className="importSectionHead">
              <div className="importSectionTitle">Where should they go?</div>
              {canKeepOwn ? (
                <div className="importSwitch" role="group" aria-label="Send every session to">
                  <button type="button" aria-pressed={allMain} disabled={busy} onClick={() => sendAll(() => MAIN)}>
                    {activeEvents.length > 1 ? "Each puzzle's Main session" : "Main session"}
                  </button>
                  <button type="button" aria-pressed={allOwn} disabled={busy} onClick={() => sendAll(ownDestination)}>
                    {single ? "Its own session" : "Keep sessions separate"}
                  </button>
                </div>
              ) : null}
            </div>

            <div className="importRows">
              {rows.map((row) => {
                const { source, choice, sessions, session } = row;
                const name = source.name || (source.event ? eventLabel(source.event) : "All solves");
                const own = ownDestination(source, choice.event);
                const ownIsNew = own !== MAIN && !matchSession(own, sessions);
                const tagCount = Object.keys(choice.tags).length;
                const open = tagsOpenFor === source.key;
                return (
                  <div key={source.key} role="group" aria-label={name} className={`importRow ${choice.skip ? "is-skipped" : ""}`}>
                    <label className="importRowName">
                      {single ? null : (
                        <input
                          type="checkbox"
                          checked={!choice.skip}
                          disabled={busy}
                          onChange={(e) => setChoice(source.key, { skip: !e.target.checked })}
                        />
                      )}
                      <span>
                        <b>{name}</b>
                        <small>{solvesText(source.count)} · {datesText(source)}</small>
                      </span>
                    </label>

                    <label className="importField">
                      <span>Puzzle</span>
                      <select
                        value={choice.event}
                        disabled={busy || choice.skip}
                        onChange={(e) => setChoice(source.key, withEvent(choice, source, e.target.value))}
                      >
                        {events.map((ev) => <option key={ev} value={ev}>{eventLabel(ev)}</option>)}
                      </select>
                    </label>

                    <label className="importField">
                      <span>Session</span>
                      <select value={sessionValue(row)} disabled={busy || choice.skip} onChange={(e) => chooseSession(row, e.target.value)}>
                        {sessions.map((s) => (
                          <option key={s.sessionID} value={s.sessionID === "main" ? "main" : `id:${s.sessionID}`}>{s.name}</option>
                        ))}
                        {ownIsNew || sessionValue(row) === "own" ? <option value="own">New: {source.name}</option> : null}
                        <option value="new">New session…</option>
                      </select>
                    </label>

                    <button
                      type="button"
                      className="importSecondary importTagsButton"
                      disabled={busy || choice.skip}
                      aria-expanded={open}
                      onClick={() => setTagsOpenFor(open ? "" : source.key)}
                    >
                      {tagCount ? `Tags (${tagCount})` : "Tags"}
                    </button>

                    {choice.destination.typed && !choice.skip ? (
                      <input
                        type="text"
                        className="importNewName"
                        value={choice.destination.name}
                        maxLength={60}
                        autoFocus
                        placeholder={`Name the new ${eventLabel(choice.event)} session`}
                        aria-label={`New session name for ${name}`}
                        disabled={busy}
                        onChange={(e) => setChoice(source.key, { destination: { name: e.target.value, typed: true } })}
                      />
                    ) : null}
                    {!choice.skip && source.practice && session?.sessionID === "main" ? (
                      <div className="importNote">
                        These are practice scrambles, not full solves. In Main they'll count toward your {eventLabel(choice.event)} averages.
                      </div>
                    ) : null}
                    {!choice.skip && !source.event ? (
                      <div className="importNote">
                        {source.guessedEvent
                          ? `The file doesn't name the puzzle. The scrambles look like ${eventLabel(source.guessedEvent)}.`
                          : "The file doesn't name the puzzle. Check it's right."}
                      </div>
                    ) : null}
                    {open && !choice.skip ? (
                      <ImportTagPicker
                        label={`Tags for ${name}`}
                        tags={choice.tags}
                        onChange={(tags) => setChoice(source.key, { tags })}
                        tagConfig={tagConfig}
                        optionsFor={optionsFor}
                        event={choice.event}
                        exclude={NO_FIELDS}
                        disabled={busy}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {single ? null : (
              <div className="importAllTags">
                <div className="importSectionTitle">Tags for every solve <small>optional</small></div>
                <ImportTagPicker
                  label="Tags for every solve"
                  tags={allTags}
                  onChange={setAllTags}
                  tagConfig={tagConfig}
                  optionsFor={optionsFor}
                  event={activeEvents.length === 1 ? activeEvents[0] : ""}
                  // A cube belongs to one puzzle, so with several it's set per session.
                  exclude={activeEvents.length === 1 ? NO_FIELDS : CUBE_ONLY}
                  disabled={busy}
                />
              </div>
            )}

            <details className="importPreview">
              <summary>Check a few solves</summary>
              {active.map(({ source }) => (
                <div key={source.key}>
                  <div className="importHint">{source.name || (source.event ? eventLabel(source.event) : "All solves")}</div>
                  {source.sample.slice(0, single ? 8 : 3).map((s, i) => (
                    <div key={i} className="importPreviewRow">
                      <b>{formatTime(s.penalty === "+2" ? s.time + 2000 : s.time, false, s.penalty)}</b>
                      <span>{s.scramble || "no scramble"}{s.note ? ` · ${s.note}` : ""}</span>
                      <small>{s.ms ? new Date(s.ms).toLocaleDateString() : "no date"}</small>
                    </div>
                  ))}
                </div>
              ))}
            </details>

            {undated > 0 ? (
              <div className="importWarning">
                {solvesText(undated)} {undated === 1 ? "has" : "have"} no date.{" "}
                {undated === total && loaded.format !== "cstimer"
                  ? "They'll be dated now."
                  : "They'll be placed before the dated solves they came with, in the same order."}
              </div>
            ) : null}
            {newEvents.length > 0 ? (
              <div className="importWarning">
                PTS doesn't know {newEvents.join(", ")}. Importing adds {newEvents.length === 1 ? "it as a new event" : "them as new events"}, or pick a puzzle above.
              </div>
            ) : null}
            {overLimit ? (
              <div className="importWarning is-blocking">
                Your account can import {fmt(allowance.limit)} solves in total, and this is {fmt(total)}. Untick some sessions to get under it.
              </div>
            ) : total > left ? (
              <div className="importWarning">
                You have room for {solvesText(left)} more (you've imported {fmt(allowance.used)} of {fmt(allowance.limit)}). Ones already here
                don't count, but if more than that are new, the import stops when it's full.
              </div>
            ) : null}
          </>
        )}

        {error ? <div className="importError" role="alert">{error}</div> : null}

        {loaded ? (
          <div className="importFooter">
            {busy ? (
              <div className="importProgress" role="status">
                <div>
                  {progress?.total
                    ? `Uploading ${fmt(progress.uploaded)} of ${fmt(progress.total)}. Keep this page open until it's done.`
                    : "Getting the solves ready…"}
                </div>
                <div className="importProgressTrack">
                  <div style={{ width: `${progress?.total ? (100 * progress.uploaded) / progress.total : 0}%` }} />
                </div>
              </div>
            ) : (
              <>
                <div className="importHint">
                  {active.length === 0
                    ? "Tick a session to import."
                    : unnamed
                      ? "Name the new session to go on."
                      : `Into ${targets.size === 1 ? `${eventLabel(active[0].choice.event)}, ${nameOf(active[0])}` : `${targets.size} sessions`}. Takes ${formatImportDuration(seconds)} after a short upload, and you can close the page meanwhile. Solves already here are skipped.`}
                </div>
                <button type="button" className="importPrimary" onClick={start} disabled={!total || unnamed || overLimit}>
                  Import {solvesText(total)}
                </button>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
