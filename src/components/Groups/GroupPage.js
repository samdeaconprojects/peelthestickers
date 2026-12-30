import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { deleteClub, getClub, joinClub, leaveClub, resetClubInvite } from "../../services/clubs";
import { GroupAvatar } from "./GroupParts";
import GroupForm from "./GroupForm";
import GroupPosts from "./GroupPosts";
import GroupComps from "./GroupComps";
import GroupMembers from "./GroupMembers";
import { groupLink, groupVars, plural } from "./groupUtils";
import "./Groups.css";

const TABS = [
  { id: "posts", label: "Posts" },
  { id: "competitions", label: "Competitions" },
  { id: "members", label: "Members" },
];

export default function GroupPage({ setUser }) {
  const { groupID } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const invite = params.get("invite") || "";
  const tab = TABS.some((t) => t.id === params.get("tab")) ? params.get("tab") : "posts";
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getClub(groupID, invite));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [groupID, invite]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  if (error && !data) {
    return (
      <div className="Page groupPage">
        <Link className="groupBack" to="/search">← Search</Link>
        <h1>{error.status === 404 ? "Group not found" : "Couldn't open this group"}</h1>
        <p className="groupEmpty">
          {error.status === 404
            ? "It may have been deleted, or it's private and you need an invite link from one of its admins."
            : error.message}
        </p>
        {error.status !== 404 ? <button type="button" className="groupBtn" onClick={load}>Try again</button> : null}
      </div>
    );
  }
  if (!data) return <div className="Page groupPage"><p className="groupEmpty">Loading…</p></div>;

  const { club, viewer } = data;
  const isAdmin = viewer.role === "OWNER" || viewer.role === "ADMIN";
  const canRead = !!viewer.role || club.visibility === "public";
  const canInvite = club.visibility === "public" || !!club.inviteCode;

  const act = async (fn) => {
    setBusy(true);
    setActionError("");
    try {
      await fn();
    } catch (err) {
      setActionError(err?.message || "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  const join = () =>
    act(async () => {
      setData(await joinClub(club.id, invite));
      // The code has done its job; keep it out of the address bar.
      if (invite) setParams({}, { replace: true });
    });

  const leave = () => {
    if (!window.confirm(`Leave ${club.name}?`)) return;
    act(async () => {
      await leaveClub(club.id);
      if (club.visibility === "public") await load();
      else navigate("/search");
    });
  };

  const remove = () => {
    if (window.prompt(`This deletes every post and competition for good. Type "${club.name}" to delete the group.`) !== club.name) return;
    act(async () => {
      await deleteClub(club.id);
      navigate("/search");
    });
  };

  const copyInvite = () =>
    act(async () => {
      const link = groupLink(club);
      try {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        window.prompt("Copy this link:", link);
      }
    });

  const resetInvite = () => {
    if (!window.confirm("Make a new invite link? The old one stops working.")) return;
    act(async () => setData(await resetClubInvite(club.id)));
  };

  return (
    <div className="Page groupPage" style={groupVars(club.color)}>
      <Link className="groupBack" to="/search">← Search</Link>
      <header className="groupHeader">
        <GroupAvatar group={club} size={86} />
        <div className="groupHeader__text">
          <h1>{club.name}</h1>
          <p className="groupHeader__meta">
            {club.visibility === "public" ? "Public group" : "Private group"} · {plural(club.memberCount, "member")}
          </p>
          {club.about ? <p className="groupHeader__about">{club.about}</p> : null}
        </div>
        <div className="groupHeader__actions">
          {!viewer.role ? (
            <button type="button" className="groupBtn groupBtn--primary" onClick={join} disabled={busy}>Join group</button>
          ) : null}
          {viewer.role && canInvite ? (
            <button type="button" className="groupBtn" onClick={copyInvite}>{copied ? "Link copied" : "Copy invite link"}</button>
          ) : null}
          {viewer.role ? (
            <details className="groupMenu">
              <summary aria-label="Group options">⋯</summary>
              <div className="groupMenu__items">
                {isAdmin ? <button type="button" onClick={() => setEditing(true)}>Edit group</button> : null}
                {isAdmin && club.visibility === "private" ? (
                  <button type="button" onClick={resetInvite}>Reset invite link</button>
                ) : null}
                {viewer.role === "OWNER" ? (
                  <button type="button" onClick={remove}>Delete group</button>
                ) : (
                  <button type="button" onClick={leave}>Leave group</button>
                )}
              </div>
            </details>
          ) : null}
        </div>
      </header>
      {actionError ? <p className="groupError" role="alert">{actionError}</p> : null}

      {canRead ? (
        <>
          <div className="groupTabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? "is-active" : ""}
                onClick={() => setParams(t.id === "posts" ? {} : { tab: t.id }, { replace: true })}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === "posts" ? <GroupPosts key={club.id} groupID={club.id} viewer={viewer} isAdmin={isAdmin} /> : null}
          {tab === "competitions" ? <GroupComps key={club.id} groupID={club.id} viewer={viewer} /> : null}
          {tab === "members" ? (
            <GroupMembers
              key={`${club.id}-${viewer.role}`}
              groupID={club.id}
              viewer={viewer}
              isAdmin={isAdmin}
              setUser={setUser}
              onChanged={load}
            />
          ) : null}
        </>
      ) : (
        <p className="groupEmpty">You've been invited. Join to see posts, competitions and members.</p>
      )}

      {editing ? (
        <GroupForm
          group={club}
          canChangeVisibility={viewer.role === "OWNER"}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setData(next);
            setEditing(false);
          }}
        />
      ) : null}
    </div>
  );
}
