import React, { useCallback, useEffect, useState } from "react";
import { allowMemberBack, getClubMembers, getRemovedMembers, removeClubMember, setClubRole } from "../../services/clubs";
import { FollowToggle, PersonRow } from "./GroupParts";
import { plural } from "./groupUtils";

const ROLE_LABEL = { OWNER: "Owner", ADMIN: "Admin" };

export default function GroupMembers({ groupID, viewer, isAdmin, setUser, onChanged }) {
  const [members, setMembers] = useState(null);
  const [hiddenCount, setHiddenCount] = useState(0);
  const [nextOffset, setNextOffset] = useState(null);
  const [removed, setRemoved] = useState([]);
  const [error, setError] = useState("");
  const isOwner = viewer.role === "OWNER";

  const load = useCallback(
    async (offset = 0) => {
      try {
        const [data, removedPeople] = await Promise.all([
          getClubMembers(groupID, offset),
          isAdmin && !offset ? getRemovedMembers(groupID) : null,
        ]);
        setMembers((prev) => (offset ? [...(prev || []), ...data.members] : data.members));
        setHiddenCount((prev) => (offset ? prev : 0) + (data.hiddenCount || 0));
        setNextOffset(data.nextOffset);
        if (removedPeople) setRemoved(removedPeople);
      } catch (err) {
        setError(err?.message || "Couldn't load members.");
      }
    },
    [groupID, isAdmin]
  );

  useEffect(() => {
    load();
  }, [load]);

  const act = async (question, fn) => {
    if (question && !window.confirm(question)) return;
    setError("");
    try {
      await fn();
      await load();
      onChanged();
    } catch (err) {
      setError(err?.message || "That didn't work.");
    }
  };

  if (!members) return error ? <p className="groupError" role="alert">{error}</p> : <p className="groupEmpty">Loading…</p>;

  return (
    <div>
      {error ? <p className="groupError" role="alert">{error}</p> : null}
      <div className="groupList">
        {members.map((person) => {
          const id = person.UserID;
          const canRemove = id !== viewer.userID && (isOwner || (isAdmin && person.Role === "MEMBER"));
          return (
            <PersonRow key={id} person={person}>
              {ROLE_LABEL[person.Role] ? <span className="groupTag">{ROLE_LABEL[person.Role]}</span> : null}
              {id !== viewer.userID ? <FollowToggle person={person} setUser={setUser} /> : null}
              {canRemove ? (
                <details className="groupMenu">
                  <summary aria-label={`Manage @${id}`}>⋯</summary>
                  <div className="groupMenu__items">
                    {isOwner ? (
                      <>
                        <button
                          type="button"
                          onClick={() => act("", () => setClubRole(groupID, id, person.Role === "ADMIN" ? "MEMBER" : "ADMIN"))}
                        >
                          {person.Role === "ADMIN" ? "Remove as admin" : "Make admin"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            act(`Make @${id} the owner? You'll become an admin and can't undo this yourself.`, () =>
                              setClubRole(groupID, id, "OWNER")
                            )
                          }
                        >
                          Make owner
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        act(`Remove @${id}? They can't rejoin until an admin lets them back in.`, () =>
                          removeClubMember(groupID, id)
                        )
                      }
                    >
                      Remove from group
                    </button>
                  </div>
                </details>
              ) : null}
            </PersonRow>
          );
        })}
      </div>
      {hiddenCount ? (
        <p className="groupHint">{plural(hiddenCount, "member")} keep{hiddenCount === 1 ? "s" : ""} their groups private.</p>
      ) : null}
      {nextOffset !== null ? (
        <button type="button" className="groupBtn" onClick={() => load(nextOffset)}>More members</button>
      ) : null}

      {removed.length ? (
        <section className="groupSection">
          <h2>Removed</h2>
          <div className="groupList">
            {removed.map((person) => (
              <PersonRow key={person.UserID} person={person}>
                <button
                  type="button"
                  className="groupBtn groupBtn--small"
                  onClick={() => act("", () => allowMemberBack(groupID, person.UserID))}
                >
                  Allow back
                </button>
              </PersonRow>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
