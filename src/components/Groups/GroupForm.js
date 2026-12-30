// Create a group, or edit one (pass `group`).
import React, { useState } from "react";
import { Choice, Dialog } from "./GroupParts";
import { createClub, updateClub } from "../../services/clubs";
import { GROUP_COLORS } from "./groupUtils";

export default function GroupForm({ group = null, canChangeVisibility = true, onClose, onSaved }) {
  const [name, setName] = useState(group?.name || "");
  const [about, setAbout] = useState(group?.about || "");
  const [color, setColor] = useState(group?.color || GROUP_COLORS[0]);
  const [visibility, setVisibility] = useState(group?.visibility || "private");
  const [compCreators, setCompCreators] = useState(group?.compCreators || "admins");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (event) => {
    event.preventDefault();
    if (
      group?.visibility === "private" &&
      visibility === "public" &&
      !window.confirm(
        "Make this group public? Everything already posted here, and every competition result, will be visible to anyone signed in."
      )
    ) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      const fields = { name, about, color, compCreators };
      if (canChangeVisibility) fields.visibility = visibility;
      onSaved(group ? await updateClub(group.id, fields) : await createClub(fields));
    } catch (err) {
      setError(err?.message || "Couldn't save the group.");
      setSaving(false);
    }
  };

  return (
    <Dialog title={group ? "Edit group" : "New group"} onClose={onClose}>
      <form className="groupForm" onSubmit={save}>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
        </label>
        <label>
          About
          <textarea
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Who it's for and what you do here"
          />
        </label>

        {canChangeVisibility ? (
          <div className="groupForm__field">
            <span>Who can see it</span>
            <Choice
              label="Who can see it"
              value={visibility}
              onChange={setVisibility}
              options={[
                { value: "private", label: "Private" },
                { value: "public", label: "Public" },
              ]}
            />
            <p className="groupHint">
              {visibility === "public"
                ? "Shows in search. Anyone signed in can read posts and results, and join."
                : "Never shows in search. People join with your invite link, and only members see what's inside."}
            </p>
          </div>
        ) : null}

        <div className="groupForm__field">
          <span>Who can start competitions</span>
          <Choice
            label="Who can start competitions"
            value={compCreators}
            onChange={setCompCreators}
            options={[
              { value: "admins", label: "Admins" },
              { value: "members", label: "All members" },
            ]}
          />
        </div>

        <div className="groupForm__field">
          <span>Color</span>
          <div className="groupSwatches" role="radiogroup" aria-label="Color">
            {GROUP_COLORS.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={color.toLowerCase() === value.toLowerCase()}
                aria-label={value}
                className={`groupSwatch${color.toLowerCase() === value.toLowerCase() ? " is-selected" : ""}`}
                style={{ background: value }}
                onClick={() => setColor(value)}
              />
            ))}
          </div>
        </div>

        {error ? <p className="groupError" role="alert">{error}</p> : null}
        <div className="groupForm__actions">
          <button type="button" className="groupBtn" onClick={onClose}>Cancel</button>
          <button type="submit" className="groupBtn groupBtn--primary" disabled={saving || name.trim().length < 3}>
            {saving ? "Saving…" : group ? "Save" : "Create group"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
