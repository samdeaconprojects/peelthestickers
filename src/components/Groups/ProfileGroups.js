// The groups someone is in, opened from the Groups tile on their profile. The
// server leaves out the ones this viewer shouldn't know about.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getClubsOf } from "../../services/clubs";
import { GroupAvatar } from "./GroupParts";
import { groupVars } from "./groupUtils";
import "./Groups.css";

const LOADING = { status: "loading", clubs: [] };

// status: "loading", "ready", "hidden" (their privacy settings) or "error".
export function useProfileGroups(userID) {
  const [groups, setGroups] = useState(LOADING);

  useEffect(() => {
    let cancelled = false;
    setGroups(LOADING);
    if (!userID) return undefined;
    getClubsOf(userID)
      .then((data) => {
        if (!cancelled) setGroups({ status: data?.hidden ? "hidden" : "ready", clubs: data?.clubs || [] });
      })
      .catch((err) => {
        console.warn("Failed to load profile groups", err);
        if (!cancelled) setGroups({ status: "error", clubs: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [userID]);

  return groups;
}

export default function ProfileGroups({ groups, userID, isOwn, onNavigate }) {
  const { status, clubs } = groups;
  const message = {
    loading: "Loading…",
    error: "Couldn't load groups.",
    hidden: `@${userID} keeps their groups private.`,
    ready: isOwn ? "You're not in any groups yet." : "Not in any groups yet.",
  }[status];

  return (
    <div className="profileGroups">
      <h4>Groups</h4>
      {clubs.length ? (
        <nav className="profileGroups__list" aria-label="Groups">
          {clubs.map((club) => (
            <Link
              key={club.id}
              to={`/groups/${club.id}`}
              className="profileGroups__group"
              style={groupVars(club.color)}
              title={club.name}
              onClick={onNavigate}
            >
              <GroupAvatar group={club} size={64} />
              <span className="profileGroups__name">{club.name}</span>
            </Link>
          ))}
        </nav>
      ) : (
        <div className="friendsListStatus">{message}</div>
      )}
      {isOwn ? (
        <Link className="profileGroups__find" to="/search" onClick={onNavigate}>
          Find or start a group
        </Link>
      ) : null}
    </div>
  );
}
