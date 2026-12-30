// Small pieces the search, group and competition pages share.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import NameTag from "../Profile/NameTag";
import ConversationAvatar, { MAX_AVATAR_MEMBERS } from "../Social/ConversationAvatar";
import { followUser, unfollowUser } from "../../services/follow";
import { groupVars, plural } from "./groupUtils";

// The same picture a group chat has in Messages: its members' puzzles. Members
// this viewer can't see are solved cubes in the group's color.
export function GroupAvatar({ group, size = 56 }) {
  const known = group.memberProfiles || [];
  const count = Math.min(MAX_AVATAR_MEMBERS, Math.max(known.length, Number(group.memberCount) || 1));
  const members = Array.from({ length: count }, (_, i) => known[i] || { id: "hidden", color: group.color });
  return (
    <div className="groupPicture" style={{ "--picture-size": size }} aria-hidden="true">
      <ConversationAvatar conversation={{ type: "GROUP", memberProfiles: members }} />
    </div>
  );
}

export function GroupCard({ group }) {
  return (
    <Link className="groupCard" to={`/groups/${group.id}`} style={groupVars(group.color)}>
      <GroupAvatar group={group} />
      <span className="groupCard__text">
        <span className="groupCard__name">{group.name}</span>
        {group.about ? <span className="groupCard__about">{group.about}</span> : null}
        <span className="groupCard__meta">
          {group.visibility === "private" ? "Private · " : ""}
          {plural(group.memberCount, "member")}
        </span>
      </span>
    </Link>
  );
}

const FOLLOW_TEXT = { none: "Follow", requested: "Requested", following: "Following", friends: "Friends" };

function followStateOf(person) {
  if (person.Relationship === "friend") return "friends";
  if (person.Relationship === "follower") return "following";
  return person.FollowRequested ? "requested" : "none";
}

export function FollowToggle({ person, setUser }) {
  const [state, setState] = useState(() => followStateOf(person));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const toggle = async () => {
    if (state !== "none" && state !== "requested" && !window.confirm(`Unfollow @${person.UserID}?`)) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = state === "none" ? await followUser(person.UserID) : await unfollowUser(person.UserID);
      setState(result?.state || "none");
      if (result?.user) {
        setUser?.((prev) => ({
          ...(prev || {}),
          Friends: result.user.Friends || [],
          StatsAllowedFriends: result.user.StatsAllowedFriends || [],
        }));
      }
    } catch (err) {
      console.error("Follow failed:", err);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className={`groupBtn groupBtn--small${state === "none" ? " groupBtn--primary" : ""}`}
      onClick={toggle}
      disabled={busy}
    >
      {failed ? "Try again" : FOLLOW_TEXT[state] || FOLLOW_TEXT.none}
    </button>
  );
}

export function PersonRow({ person, children }) {
  return (
    <div className="personRow">
      <NameTag user={person} size="xs" variant="profile-corner" />
      <span className="personRow__name">{person.Name !== person.UserID ? person.Name : ""}</span>
      <span className="personRow__actions">{children}</span>
    </div>
  );
}

export function Dialog({ title, onClose, children }) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="groupDialogOverlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="groupDialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

// One choice out of a few, shown side by side.
export function Choice({ label, value, options, onChange }) {
  return (
    <div className="groupChoice" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`groupChoice__option${value === option.value ? " is-selected" : ""}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
