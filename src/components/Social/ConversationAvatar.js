// A conversation's picture: the other person's profile puzzle, or a grid of the
// members' for a group chat. Styled in Social.css.
import React, { memo } from "react";
import PuzzleSVG from "../PuzzleSVGs/PuzzleSVG";

// The most members a group chat's picture shows.
export const MAX_AVATAR_MEMBERS = 9;

const getGroupAvatarGridConfig = (memberCount) => {
  const count = Math.max(1, Math.min(Number(memberCount) || 0, 9));

  if (count === 1) return { cols: 1, rows: 1, densityClass: "groupAvatarCluster--solo" };
  if (count === 2) return { cols: 2, rows: 1, densityClass: "groupAvatarCluster--wide" };
  if (count <= 4) return { cols: 2, rows: 2, densityClass: "groupAvatarCluster--quad" };
  if (count <= 6) return { cols: 3, rows: 2, densityClass: "groupAvatarCluster--compact" };
  return { cols: 3, rows: 3, densityClass: "groupAvatarCluster--dense" };
};

export const buildConversationMembers = (memberIDs, profilesById, currentUser) =>
  (Array.isArray(memberIDs) ? memberIDs : [])
    .map((memberID) => {
      const id = String(memberID || "").trim();
      if (!id) return null;
      if (id === currentUser?.UserID) {
        return {
          id,
          name: currentUser?.Name || currentUser?.Username || id,
          username: currentUser?.Username || id,
          color: currentUser?.Color || currentUser?.color || "#2EC4B6",
          profileEvent: currentUser?.ProfileEvent || "333",
          profileScramble: currentUser?.ProfileScramble || "",
          isYou: true,
        };
      }
      const profile = profilesById?.[id] || null;
      return {
        id,
        name: profile?.Name || profile?.name || id,
        username: profile?.Username || profile?.username || id,
        color: profile?.Color || profile?.color || "#cccccc",
        profileEvent: profile?.ProfileEvent || profile?.profileEvent || "333",
        profileScramble: profile?.ProfileScramble || profile?.profileScramble || "",
        isYou: false,
      };
    })
    .filter(Boolean);

function ProfilePuzzle({ person, className = "" }) {
  const event = person.profileEvent || "333";
  return (
    <div className={`${className} postNameCube postNameCube--${event.toLowerCase()}`}>
      <PuzzleSVG
        event={event}
        scramble={person.profileScramble || ""}
        isMusicPlayer={false}
        isTimerCube={false}
        isNameTagCube={true}
      />
    </div>
  );
}

// conversation: { type, memberProfiles } for a group chat, else
// { color, profileEvent, profileScramble }.
function ConversationAvatar({ conversation }) {
  if (conversation.type !== "GROUP") {
    return (
      <div className="profilePicturePost" style={{ borderColor: conversation.color || "#2EC4B6" }}>
        <ProfilePuzzle person={conversation} />
      </div>
    );
  }

  const members = conversation.memberProfiles || [];
  const grid = getGroupAvatarGridConfig(members.length);
  return (
    <div className="profilePicturePost profilePicturePost--group">
      <div
        className={`groupAvatarCluster ${grid.densityClass}`}
        style={{ "--group-grid-cols": grid.cols, "--group-grid-rows": grid.rows }}
      >
        {members.slice(0, MAX_AVATAR_MEMBERS).map((member, idx) => (
          <div
            key={`${member.id}-${idx}`}
            className="groupAvatarMini"
            style={{ borderColor: member.color || "#cccccc" }}
          >
            <ProfilePuzzle person={member} className="groupAvatarMiniCube" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default memo(ConversationAvatar);
