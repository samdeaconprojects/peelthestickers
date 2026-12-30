// Find people and groups. With nothing typed it's a place to browse: the
// groups you're in, then the public ones.
import React, { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getMyClubs, searchAll } from "../../services/clubs";
import { FollowToggle, GroupCard, PersonRow } from "./GroupParts";
import GroupForm from "./GroupForm";
import SearchIcon from "../../assets/Search.svg";
import "./Groups.css";

const TYPING_DELAY_MS = 250;

export default function SearchPage({ setUser, onOpenSettings }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") || "");
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [myGroups, setMyGroups] = useState(null);
  const [creating, setCreating] = useState(false);

  const query = text.trim();

  useEffect(() => {
    let cancelled = false;
    getMyClubs()
      .then((clubs) => !cancelled && setMyGroups(clubs))
      .catch((err) => !cancelled && setError(err?.message || "Couldn't load your groups."));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      async () => {
        // Kept in the address so Back returns to the same results.
        setParams(query ? { q: query } : {}, { replace: true });
        setError("");
        try {
          const data = await searchAll(query);
          if (cancelled) return;
          setResults({ ...data, for: query });
        } catch (err) {
          if (!cancelled) setError(err?.message || "Search didn't work.");
        }
      },
      query ? TYPING_DELAY_MS : 0
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, attempt]);

  const people = results?.people || [];
  const clubs = results?.clubs || [];
  const settled = results?.for === query;
  const myIDs = new Set((myGroups || []).map((g) => g.id));
  const browseGroups = query ? clubs : clubs.filter((g) => !myIDs.has(g.id));
  // Your private groups aren't in the public search, so match them here.
  const myMatches = query
    ? (myGroups || []).filter((g) => g.visibility === "private" && g.name.toLowerCase().includes(query.toLowerCase()))
    : [];
  const foundGroups = [...myMatches, ...browseGroups];

  return (
    <div className="Page groupPage">
      <Link className="groupBack" to="/social">← Social</Link>
      <h1 className="groupSrOnly">Search</h1>
      <label className="groupSearchBox">
        <img src={SearchIcon} alt="" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search people and groups"
          aria-label="Search people and groups"
          autoFocus
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      {error ? (
        <p className="groupError" role="alert">
          {error}{" "}
          <button type="button" className="groupTextBtn" onClick={() => { setError(""); setAttempt((n) => n + 1); }}>Try again</button>
        </p>
      ) : null}

      {query.length >= 2 ? (
        <section className="groupSection" aria-busy={!settled && !error}>
          <h2>People</h2>
          {people.length ? (
            <div className="groupList">
              {people.map((person) => (
                <PersonRow key={person.UserID} person={person}>
                  {person.PrivateAccount ? <span className="groupTag">Private</span> : null}
                  <FollowToggle person={person} setUser={setUser} />
                </PersonRow>
              ))}
            </div>
          ) : (
            <p className="groupEmpty">{settled ? `Nobody matches “${query}”.` : error ? "" : "Searching…"}</p>
          )}
        </section>
      ) : null}

      {!query ? (
        <section className="groupSection">
          <div className="groupSection__head">
            <h2>Your groups</h2>
            <button type="button" className="groupBtn groupBtn--small" onClick={() => setCreating(true)}>New group</button>
          </div>
          {myGroups?.length ? (
            <div className="groupGrid">{myGroups.map((g) => <GroupCard key={g.id} group={g} />)}</div>
          ) : (
            <p className="groupEmpty">
              {myGroups ? "You're not in any groups yet. Join one below, or start your own." : error ? "" : "Loading…"}
            </p>
          )}
        </section>
      ) : null}

      <section className="groupSection" aria-busy={!settled && !error}>
        <h2>{query ? "Groups" : "Public groups"}</h2>
        {foundGroups.length ? (
          <div className="groupGrid">{foundGroups.map((g) => <GroupCard key={g.id} group={g} />)}</div>
        ) : (
          <p className="groupEmpty">
            {!settled ? (error ? "" : "Loading…") : query ? `No groups match “${query}”.` : "No other public groups yet."}
          </p>
        )}
      </section>

      <p className="groupHint">
        You decide who can find you.{" "}
        <button type="button" className="groupTextBtn" onClick={() => onOpenSettings?.("privacy")}>Privacy settings</button>
      </p>

      {creating ? (
        <GroupForm onClose={() => setCreating(false)} onSaved={({ club }) => navigate(`/groups/${club.id}`)} />
      ) : null}
    </div>
  );
}
