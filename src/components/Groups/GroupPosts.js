import React, { useCallback, useEffect, useState } from "react";
import NameTag from "../Profile/NameTag";
import Post from "../Profile/Post";
import PostDetail from "../Profile/PostDetail";
import StatSharePost from "../Profile/StatSharePost";
import { commentOnClubPost, createClubPost, deleteClubPost, getClubPosts } from "../../services/clubs";
import { formatWhen } from "./groupUtils";

const COMMENTS_SHOWN = 3;

function GroupPost({ groupID, post, author, isMember, canDelete, onDeleted, onComments }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const person = author || { UserID: post.AuthorID, Name: post.AuthorID };
  const comments = Array.isArray(post.Comments) ? post.Comments : [];
  const shown = showAll ? comments : comments.slice(-COMMENTS_SHOWN);
  const solves = Array.isArray(post.SolveList) ? post.SolveList : [];

  const comment = async (event) => {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      const { comments: next } = await commentOnClubPost(groupID, post.PostID, text.trim());
      onComments(post.PostID, next);
      setText("");
    } catch (err) {
      setError(err?.message || "Couldn't add your comment.");
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this post and its comments?")) return;
    try {
      await deleteClubPost(groupID, post.PostID);
      onDeleted(post.PostID);
    } catch (err) {
      setError(err?.message || "Couldn't delete the post.");
    }
  };

  return (
    <article className="groupPost">
      <header className="groupPost__head">
        <NameTag user={person} size="xs" variant="profile-corner" />
        <time dateTime={post.CreatedAt}>{formatWhen(post.CreatedAt)}</time>
        {canDelete ? (
          <button type="button" className="groupTextBtn groupPost__delete" onClick={remove}>Delete</button>
        ) : null}
      </header>
      {post.Note ? <p className="groupPost__note">{post.Note}</p> : null}
      {post.StatShare ? (
        <div className="groupPost__share">
          <StatSharePost note="" statShare={post.StatShare} shareColor={person.Color} />
        </div>
      ) : solves.length ? (
        <div className="groupPost__share">
          <Post
            name={person.Name}
            user={person}
            solveList={solves}
            postColor={person.Color}
            postType={post.PostType}
            showMeta={false}
            onClick={() => setOpen(true)}
          />
        </div>
      ) : null}

      {comments.length || isMember ? (
        <div className="groupPost__comments">
          {comments.length > shown.length ? (
            <button type="button" className="groupTextBtn" onClick={() => setShowAll(true)}>
              Show all {comments.length} comments
            </button>
          ) : null}
          {shown.map((c, i) => (
            <p key={`${c.createdAt}-${i}`} className="groupComment">
              <strong>@{c.userID}</strong> {c.text}
            </p>
          ))}
          {isMember ? (
            <form className="groupPost__reply" onSubmit={comment}>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Add a comment"
                aria-label="Add a comment"
                maxLength={1000}
              />
              {text.trim() ? (
                <button type="submit" className="groupBtn groupBtn--small" disabled={sending}>Send</button>
              ) : null}
            </form>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="groupError" role="alert">{error}</p> : null}

      {open ? (
        <PostDetail
          author={person.Name}
          authorUser={person}
          date={post.CreatedAt}
          solveList={solves}
          note={post.Note}
          postType={post.PostType}
          postColor={person.Color}
          comments={comments}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </article>
  );
}

export default function GroupPosts({ groupID, viewer, isAdmin }) {
  const [posts, setPosts] = useState(null);
  const [authors, setAuthors] = useState({});
  const [nextBefore, setNextBefore] = useState(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    async (before = "") => {
      try {
        const data = await getClubPosts(groupID, before);
        setPosts((prev) => (before ? [...(prev || []), ...data.posts] : data.posts));
        setAuthors((prev) => ({ ...prev, ...data.authors }));
        setNextBefore(data.nextBefore);
        setError("");
      } catch (err) {
        setError(err?.message || "Couldn't load posts.");
      }
    },
    [groupID]
  );

  useEffect(() => {
    load();
  }, [load]);

  const publish = async (event) => {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await createClubPost(groupID, { note: draft.trim() });
      setPosts((prev) => [data.post, ...(prev || [])]);
      setAuthors((prev) => ({ ...prev, ...data.authors }));
      setDraft("");
    } catch (err) {
      setError(err?.message || "Couldn't post that.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="groupPosts">
      {viewer.role ? (
        <form className="groupComposer" onSubmit={publish}>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write something to the group"
            aria-label="Write something to the group"
            rows={2}
            maxLength={2000}
          />
          <div className="groupComposer__row">
            <span className="groupHint">To post a solve or a chart, use Share on it and pick this group.</span>
            <button type="submit" className="groupBtn groupBtn--primary" disabled={!draft.trim() || busy}>
              {busy ? "Posting…" : "Post"}
            </button>
          </div>
        </form>
      ) : null}
      {error ? <p className="groupError" role="alert">{error}</p> : null}
      {posts === null ? (
        error ? null : <p className="groupEmpty">Loading…</p>
      ) : posts.length ? (
        posts.map((post) => (
          <GroupPost
            key={post.PostID}
            groupID={groupID}
            post={post}
            author={authors[post.AuthorID]}
            isMember={!!viewer.role}
            canDelete={isAdmin || post.AuthorID === viewer.userID}
            onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.PostID !== id))}
            onComments={(id, comments) =>
              setPosts((prev) => prev.map((p) => (p.PostID === id ? { ...p, Comments: comments } : p)))
            }
          />
        ))
      ) : (
        <p className="groupEmpty">No posts yet.{viewer.role ? " Write the first one." : ""}</p>
      )}
      {nextBefore ? (
        <button type="button" className="groupBtn" onClick={() => load(nextBefore)}>Older posts</button>
      ) : null}
    </div>
  );
}
