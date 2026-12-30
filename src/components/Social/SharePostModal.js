import React, { memo, useEffect, useRef, useState } from "react";
import ConversationAvatar from "./ConversationAvatar";
import { GroupAvatar } from "../Groups/GroupParts";
import { inkFor, plural } from "../Groups/groupUtils";
import Post from "../Profile/Post";
import StatSharePost from "../Profile/StatSharePost";
import "../Groups/Groups.css";
import "./SharePostModal.css";

// Long lists get a search box.
const SEARCH_FROM = 7;

const ICONS = {
  feed: <path d="M3 10.8 12 3.5l9 7.3V20a1 1 0 0 1-1 1h-5v-6.5H9V21H4a1 1 0 0 1-1-1z" />,
  message: <path d="M5.5 4h13A2.5 2.5 0 0 1 21 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-5 4.5V16h-.5A2.5 2.5 0 0 1 3 13.5v-7A2.5 2.5 0 0 1 5.5 4z" />,
  group: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.4-4 2.9-6 6.5-6s6.1 2 6.5 6z" />
      <path d="M15.5 4.8a3.3 3.3 0 0 1 0 6.4M18 14.5c2.1.8 3.3 2.6 3.5 5.5" />
    </>
  ),
};

const TARGETS = [
  { value: "feed", label: "Social home" },
  { value: "message", label: "Messages" },
  { value: "group", label: "Groups" },
];

// The post as it will look once shared. Memoized: a chart can hold thousands of
// solves, and typing a caption re-renders the popup on every key.
const PostPreview = memo(function PostPreview({ post, color }) {
  return (
    // inert: nothing in it can be clicked or tabbed to.
    <div className="sharePostPreview groupPost__share" role="group" aria-label="Post preview" inert="">
      {post.statShare ? (
        <StatSharePost statShare={post.statShare} shareColor={color} />
      ) : (
        <Post
          solveList={post.solveList}
          postColor={color}
          postType={post.postType}
          showMeta={false}
        />
      )}
    </div>
  );
});

// Pick one conversation or group. Remounted (by key) when the target changes,
// so the search text starts empty.
function DestinationPicker({ label, options, selectedID, onSelect, disabled, status }) {
  const [query, setQuery] = useState("");

  if (!options.length) return <p className="sharePostHint">{status}</p>;

  const needle = query.trim().toLowerCase();
  const shown = needle ? options.filter((option) => option.name.toLowerCase().includes(needle)) : options;

  return (
    <>
      {options.length >= SEARCH_FROM ? (
        <input
          type="text"
          className="sharePostField sharePostSearch"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search"
          aria-label={`Search: ${label}`}
          disabled={disabled}
        />
      ) : null}
      <div className="sharePostList" role="radiogroup" aria-label={label}>
        {shown.map((option) => (
          <label key={option.id} className={`sharePostRow ${selectedID === option.id ? "is-active" : ""}`}>
            <input
              type="radio"
              className="sharePostRadio"
              name="share-post-destination"
              value={option.id}
              checked={selectedID === option.id}
              onChange={() => onSelect?.(option.id)}
              disabled={disabled}
            />
            <span className="sharePostAvatar" aria-hidden="true">{option.avatar}</span>
            <span className="sharePostRowText">
              <span className="sharePostRowName">{option.name}</span>
              {option.meta ? <span className="sharePostRowMeta">{option.meta}</span> : null}
            </span>
            <span className="sharePostCheck" aria-hidden="true" />
          </label>
        ))}
        {shown.length ? null : <p className="sharePostHint">No matches.</p>}
      </div>
    </>
  );
}

function SharePostModal({
  isOpen,
  post = null,
  profileColor = "#2EC4B6",
  caption = "",
  targetType = "feed",
  onTargetTypeChange,
  availableConversations = [],
  selectedConversationID = "",
  onSelectedConversationChange,
  availableGroups = [],
  selectedGroupID = "",
  onSelectedGroupChange,
  onCaptionChange,
  onCancel,
  onConfirm,
  isSubmitting = false,
  isLoadingDestinations = false,
  groupsStatus = "ready",
  error = "",
}) {
  const inputRef = useRef(null);
  const needsChoice =
    (targetType === "message" && !selectedConversationID) || (targetType === "group" && !selectedGroupID);
  const canShare = !isSubmitting && !needsChoice;

  // Only on open: the callbacks below change on every App render, and
  // refocusing then would pull the cursor out of the search box.
  useEffect(() => {
    if (isOpen) inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const onKeyDown = (event) => {
      if (event.key === "Escape" && !isSubmitting) onCancel?.();
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canShare) {
        onConfirm?.();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isSubmitting, canShare, onCancel, onConfirm]);

  if (!isOpen) return null;

  return (
    <div
      className="sharePostOverlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) onCancel?.();
      }}
    >
      <div
        className={`sharePostModal ${post?.statShare ? "sharePostModal--chart" : ""}`}
        style={{ "--share-accent": profileColor, "--share-ink": inkFor(profileColor) }}
        role="dialog"
        aria-modal="true"
        aria-label="Share post"
      >
        <div className="sharePostBody">
          {post?.statShare || post?.solveList?.length ? <PostPreview post={post} color={profileColor} /> : null}

          <div className="sharePostTargets" role="radiogroup" aria-label="Share to">
            {TARGETS.map(({ value, label }) => (
              <label key={value} className={`sharePostTarget ${targetType === value ? "is-active" : ""}`}>
                <input
                  type="radio"
                  className="sharePostRadio"
                  name="share-post-target"
                  value={value}
                  checked={targetType === value}
                  onChange={() => onTargetTypeChange?.(value)}
                  disabled={isSubmitting}
                />
                <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[value]}</svg>
                <span>{label}</span>
              </label>
            ))}
          </div>

          {targetType === "message" ? (
            <DestinationPicker
              key="message"
              label="Conversation"
              options={availableConversations.map((conversation) => ({
                id: conversation.conversationID,
                name: conversation.label || conversation.conversationID,
                avatar: <ConversationAvatar conversation={conversation} />,
                meta: conversation.type === "GROUP" ? "Group chat" : "",
              }))}
              selectedID={selectedConversationID}
              onSelect={onSelectedConversationChange}
              disabled={isSubmitting}
              status={
                isLoadingDestinations
                  ? "Loading your conversations…"
                  : "No conversations yet. Add a friend or start a group chat to share there."
              }
            />
          ) : null}

          {targetType === "group" ? (
            <DestinationPicker
              key="group"
              label="Group"
              options={availableGroups.map((group) => ({
                id: group.id,
                name: group.name,
                avatar: <GroupAvatar group={group} size={40} />,
                meta: `${group.visibility === "public" ? "Public" : "Private"} · ${plural(
                  group.memberCount || 1,
                  "member"
                )}`,
              }))}
              selectedID={selectedGroupID}
              onSelect={onSelectedGroupChange}
              disabled={isSubmitting}
              status={
                groupsStatus === "loading"
                  ? "Loading your groups…"
                  : groupsStatus === "failed"
                    ? "Couldn't load your groups. Close this and try again."
                    : "You're not in any groups yet. Join or create one to share there."
              }
            />
          ) : null}

          <label className="sharePostLabel" htmlFor="share-post-caption">
            Caption
          </label>
          <textarea
            id="share-post-caption"
            ref={inputRef}
            className="sharePostField sharePostInput"
            value={caption}
            onChange={(event) => onCaptionChange?.(event.target.value)}
            placeholder="Say something about this post..."
            rows={2}
            disabled={isSubmitting}
          />

          {error ? <div className="sharePostError" role="alert">{error}</div> : null}
        </div>

        <div className="sharePostActions">
          <button type="button" className="sharePostBtn" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </button>
          <button
            type="button"
            className="sharePostBtn sharePostBtn--primary"
            onClick={onConfirm}
            disabled={!canShare}
          >
            {isSubmitting ? "Sharing…" : "Share"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default SharePostModal;
