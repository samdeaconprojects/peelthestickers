// The groups someone is in, on their profile. The server leaves out the ones
// this viewer shouldn't know about.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getClubsOf } from "../../services/clubs";
import { groupVars } from "./groupUtils";
import "./Groups.css";

export default function ProfileGroups({ userID }) {
  const [clubs, setClubs] = useState([]);

  useEffect(() => {
    let cancelled = false;
    setClubs([]);
    if (!userID) return undefined;
    getClubsOf(userID)
      .then((data) => !cancelled && setClubs(data?.clubs || []))
      .catch((err) => console.warn("Failed to load profile groups", err));
    return () => {
      cancelled = true;
    };
  }, [userID]);

  if (!clubs.length) return null;
  return (
    <nav className="profileGroups" aria-label="Groups">
      {clubs.map((club) => (
        <Link key={club.id} to={`/groups/${club.id}`} className="profileGroups__chip" style={groupVars(club.color)}>
          {club.name}
        </Link>
      ))}
    </nav>
  );
}
