// One group competition: solve the scrambles with the normal timer, then see
// how everyone did. App hides the player bar here so its timer can't also
// catch the spacebar.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { getPuzzleBoxClass } from "../Detail/Detail";
import NameTag from "../Profile/NameTag";
import PuzzleSVG from "../PuzzleSVGs/PuzzleSVG";
import Timer from "../Timer/Timer";
import { addSolve } from "../../services/addSolve";
import { updateSolvePenalty } from "../../services/updateSolvePenalty";
import { deleteClubComp, getClub, getClubComp, setCompPenalty, submitCompAttempt } from "../../services/clubs";
import { Choice } from "./GroupParts";
import { eventLabel, formatAttempt, formatLabel, formatResult, groupVars, plural, timeLeft } from "./groupUtils";
import "./Groups.css";

const REFRESH_MS = 20000;

export default function GroupCompPage({ user, onSolveSaved }) {
  const { groupID, compID } = useParams();
  const navigate = useNavigate();
  const [group, setGroup] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [unsent, setUnsent] = useState(null); // a time that hasn't reached the server
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const unsentRef = useRef(null);
  const historyRef = useRef(null); // the user's own copy of the latest attempt

  const load = useCallback(async () => {
    try {
      const next = await getClubComp(groupID, compID);
      // A refresh that started before an attempt was saved would undo it.
      if (!savingRef.current) setData(next);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [groupID, compID]);

  useEffect(() => {
    load();
    getClub(groupID).then(({ club }) => setGroup(club)).catch(() => {});
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [groupID, load]);

  // Competition solves count in your own stats too, in the event's main session.
  const saveToHistory = (solve) => {
    historyRef.current = addSolve(user.UserID, {
      event: data.comp.event,
      sessionID: "main",
      rawTimeMs: solve.ms,
      penalty: null,
      scramble: solve.scramble,
      tags: { SolveSource: "Group Competition" },
    })
      .then((res) => {
        onSolveSaved?.("add", res);
        return { ref: res?.item?.SK, ms: solve.ms };
      })
      .catch((err) => {
        console.error("Failed to save the competition solve to your history:", err);
        setNotice("Your result counts here, but the solve couldn't be saved to your own stats.");
        return null;
      });
  };

  const send = async (solve) => {
    savingRef.current = true;
    setSaving(true);
    setNotice("");
    try {
      const { entry } = await submitCompAttempt(groupID, compID, { index: solve.index, ms: solve.ms });
      unsentRef.current = null;
      setUnsent(null);
      setData((prev) => ({ ...prev, entry }));
      saveToHistory(solve);
    } catch (err) {
      const settled = err?.status >= 400 && err.status < 500 && err.status !== 429;
      unsentRef.current = settled ? null : solve;
      setUnsent(unsentRef.current);
      setNotice(settled ? err.message : `Couldn't send ${formatAttempt({ ms: solve.ms })}. Keep this page open and try again.`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    load();
  };

  const handleTime = (ms) => {
    // Ignore the timer while the last attempt is on its way.
    if (savingRef.current || unsentRef.current || !data?.entry?.nextScramble) return false;
    if (ms < 300 && !window.confirm("That solve is under 0.30 seconds. Keep it?")) return false;
    send({ index: data.entry.attempts.length, ms: Math.round(ms), scramble: data.entry.nextScramble });
    return true;
  };

  const changePenalty = async (value) => {
    const penalty = value || null;
    try {
      const { entry } = await setCompPenalty(groupID, compID, data.entry.attempts.length - 1, penalty);
      setData((prev) => ({ ...prev, entry }));
      load();
      const saved = await historyRef.current;
      if (saved?.ref) onSolveSaved?.("update", await updateSolvePenalty(user.UserID, saved.ref, saved.ms, penalty));
    } catch (err) {
      setNotice(err?.message || "Couldn't change the penalty.");
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this competition and everyone's results?")) return;
    try {
      await deleteClubComp(groupID, compID);
      navigate(`/groups/${groupID}?tab=competitions`);
    } catch (err) {
      setNotice(err?.message || "Couldn't delete it.");
    }
  };

  const back = (
    <Link className="groupBack" to={`/groups/${groupID}?tab=competitions`}>← {group?.name || "Group"}</Link>
  );
  if (!data) {
    return (
      <div className="Page groupPage">
        {back}
        <p className="groupEmpty">
          {!error ? "Loading…" : error.status === 404 ? "This competition isn't here, or it's in a private group." : error.message}
        </p>
      </div>
    );
  }

  const { comp, entry, isMember, rows, people } = data;
  const last = entry.attempts[entry.attempts.length - 1];
  const solving = isMember && !comp.ended && !entry.done;

  return (
    <div className="Page groupPage" style={groupVars(group?.color)}>
      {back}
      <header className="compHeader">
        <div>
          <h1>{comp.title}</h1>
          <p className="groupHeader__meta">
            {eventLabel(comp.event)} · {formatLabel(comp.format)} · {plural(comp.entrants, "entrant")} · {timeLeft(comp.endsAt)}
          </p>
        </div>
        {comp.canDelete ? <button type="button" className="groupTextBtn" onClick={remove}>Delete</button> : null}
      </header>

      {!isMember && !comp.ended ? (
        <p className="groupEmpty">
          <Link to={`/groups/${groupID}`}>Join the group</Link> to compete.
        </p>
      ) : null}

      {isMember && (solving || entry.attempts.length) ? (
        <section className="compEntry" aria-label="Your solves">
          <ol className="compAttempts">
            {Array.from({ length: comp.attempts }, (_, i) => (
              <li key={i} className={i === entry.attempts.length && solving ? "is-next" : ""}>
                {entry.attempts[i] ? formatAttempt(entry.attempts[i]) : "–"}
              </li>
            ))}
          </ol>
          {last && !comp.ended ? (
            <div className="compPenalty">
              <span>Solve {entry.attempts.length}</span>
              <Choice
                label={`Penalty for solve ${entry.attempts.length}`}
                value={last.penalty || ""}
                onChange={changePenalty}
                options={[
                  { value: "", label: "OK" },
                  { value: "+2", label: "+2" },
                  { value: "DNF", label: "DNF" },
                ]}
              />
            </div>
          ) : null}
          {notice ? (
            <p className="groupError" role="alert">
              {notice}{" "}
              {unsent ? (
                <button type="button" className="groupTextBtn" onClick={() => send(unsent)} disabled={saving}>Try again</button>
              ) : null}
            </p>
          ) : null}
          {solving ? (
            <>
              <div className="compScramble">
                <p>{entry.nextScramble}</p>
                <div className={getPuzzleBoxClass(comp.event)} aria-hidden="true">
                  <PuzzleSVG event={comp.event} scramble={entry.nextScramble} isTimerCube={false} />
                </div>
              </div>
              {/* The class is what lets touches on this area run the timer. */}
              <div className="home-timer-row compTimer">
                <Timer addTime={handleTime} activeScramble={entry.nextScramble} compact />
              </div>
            </>
          ) : null}
        </section>
      ) : notice ? (
        <p className="groupError" role="alert">{notice}</p>
      ) : null}

      <section className="groupSection">
        <h2>{comp.ended ? "Final results" : "Results so far"}</h2>
        {rows.length ? (
          <div className="compTableWrap">
            <table className="compTable">
              <thead>
                <tr>
                  <th scope="col">Place</th>
                  <th scope="col">Name</th>
                  <th scope="col">Result</th>
                  <th scope="col">Best</th>
                  <th scope="col" className="compTable__solves">Solves</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.userID} className={row.userID === user.UserID ? "is-you" : ""}>
                    <td>{row.place || "–"}</td>
                    <td><NameTag user={people[row.userID] || { UserID: row.userID }} size="xs" variant="profile-corner" /></td>
                    <td className="compTable__result">
                      {row.done ? formatResult(row.result) : `${row.attempts.length} of ${comp.attempts}`}
                    </td>
                    <td>{formatResult(row.best)}</td>
                    <td className="compTable__solves">{row.attempts.map(formatAttempt).join("  ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="groupEmpty">Nobody has solved yet.</p>
        )}
      </section>

      {entry.scrambles.length && (entry.done || comp.ended) ? (
        <details className="compScrambles">
          <summary>Scrambles</summary>
          <ol>{entry.scrambles.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </details>
      ) : null}
    </div>
  );
}
