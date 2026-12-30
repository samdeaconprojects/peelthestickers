import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createClubComp, getClubComps } from "../../services/clubs";
import { generateScrambleForEvent } from "../../services/scrambleService";
import { Dialog } from "./GroupParts";
import { COMP_DURATIONS, COMP_EVENTS, COMP_FORMATS, eventLabel, formatLabel, plural, timeLeft } from "./groupUtils";

function CompForm({ groupID, onClose, onCreated }) {
  const [title, setTitle] = useState("");
  const [event, setEvent] = useState("333");
  const [format, setFormat] = useState("ao5");
  const [durationMs, setDurationMs] = useState(7 * 24 * 3600000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const create = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const { attempts } = COMP_FORMATS.find((f) => f.id === format);
      const scrambles = [];
      for (let i = 0; i < attempts; i += 1) scrambles.push(await generateScrambleForEvent(event));
      const { comp } = await createClubComp(groupID, { title, event, format, durationMs, scrambles });
      onCreated(comp);
    } catch (err) {
      setError(err?.message || "Couldn't start the competition.");
      setSaving(false);
    }
  };

  return (
    <Dialog title="New competition" onClose={onClose}>
      <form className="groupForm" onSubmit={create}>
        <label>
          Name
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Weekly 3x3" autoFocus />
        </label>
        <label>
          Event
          <select value={event} onChange={(e) => setEvent(e.target.value)}>
            {COMP_EVENTS.map((id) => <option key={id} value={id}>{eventLabel(id)}</option>)}
          </select>
        </label>
        <label>
          Format
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            {COMP_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
        <label>
          Open for
          <select value={durationMs} onChange={(e) => setDurationMs(Number(e.target.value))}>
            {COMP_DURATIONS.map((d) => <option key={d.ms} value={d.ms}>{d.label}</option>)}
          </select>
        </label>
        <p className="groupHint">It starts right away. Everyone gets the same scrambles, one at a time, and one try at each.</p>
        {error ? <p className="groupError" role="alert">{error}</p> : null}
        <div className="groupForm__actions">
          <button type="button" className="groupBtn" onClick={onClose}>Cancel</button>
          <button type="submit" className="groupBtn groupBtn--primary" disabled={saving || !title.trim()}>
            {saving ? "Making scrambles…" : "Start competition"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default function GroupComps({ groupID, viewer }) {
  const navigate = useNavigate();
  const [comps, setComps] = useState(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getClubComps(groupID)
      .then((items) => !cancelled && setComps(items))
      .catch((err) => !cancelled && setError(err?.message || "Couldn't load competitions."));
    return () => {
      cancelled = true;
    };
  }, [groupID]);

  const row = (comp) => (
    <Link key={comp.id} className="compRow" to={`/groups/${groupID}/compete/${comp.id}`}>
      <span className="compRow__title">{comp.title}</span>
      <span className="compRow__meta">
        {eventLabel(comp.event)} · {formatLabel(comp.format)} · {plural(comp.entrants, "entrant")}
      </span>
      <span className="compRow__time">{timeLeft(comp.endsAt)}</span>
    </Link>
  );
  const open = (comps || []).filter((c) => !c.ended);
  const ended = (comps || []).filter((c) => c.ended);

  return (
    <div>
      {viewer.canCreateComp ? (
        <button type="button" className="groupBtn groupBtn--primary" onClick={() => setCreating(true)}>New competition</button>
      ) : null}
      {error ? <p className="groupError" role="alert">{error}</p> : null}
      {comps === null && !error ? <p className="groupEmpty">Loading…</p> : null}
      {comps && !comps.length ? <p className="groupEmpty">No competitions yet.</p> : null}
      {open.length ? <section className="groupSection"><h2>Open now</h2><div className="groupList">{open.map(row)}</div></section> : null}
      {ended.length ? <section className="groupSection"><h2>Finished</h2><div className="groupList">{ended.map(row)}</div></section> : null}
      {creating ? (
        <CompForm
          groupID={groupID}
          onClose={() => setCreating(false)}
          onCreated={(comp) => navigate(`/groups/${groupID}/compete/${comp.id}`)}
        />
      ) : null}
    </div>
  );
}
