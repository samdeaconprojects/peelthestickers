import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./TutorialGuide.css";
import { buildTutorialChapters } from "./tutorialContent";
import { getPrimaryModifierLabel } from "../../utils/keybindings";

function matchesQuery(item, q) {
  return `${item.name} ${item.desc || ""} ${item.keys || ""}`.toLowerCase().includes(q);
}

// Full-screen guide to every page and control. Rendered in a portal above the Settings
// window; Esc closes the guide only (Settings stays open underneath).
function TutorialGuide({ onClose, initialChapter = "" }) {
  const chapters = useMemo(
    () => buildTutorialChapters({ primary: getPrimaryModifierLabel() }),
    []
  );
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState(initialChapter || chapters[0].id);
  const bodyRef = useRef(null);
  const chapterRefs = useRef({});
  const tocRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const q = query.trim().toLowerCase();
  const visibleChapters = useMemo(() => {
    if (!q) return chapters;
    return chapters
      .map((chapter) => {
        const chapterHit = `${chapter.title} ${chapter.intro}`.toLowerCase().includes(q);
        const groups = chapter.groups
          .map((group) => ({
            ...group,
            items:
              chapterHit || group.title.toLowerCase().includes(q)
                ? group.items
                : group.items.filter((item) => matchesQuery(item, q)),
          }))
          .filter((group) => group.items.length);
        return groups.length || chapterHit ? { ...chapter, groups } : null;
      })
      .filter(Boolean);
  }, [chapters, q]);

  // Capture phase so Settings' own Esc handler (and the timer's keys) never see it.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (query) setQuery("");
        else onCloseRef.current?.();
        return;
      }
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [query]);

  const scrollToChapter = (id, behavior = "smooth") => {
    const el = chapterRefs.current[id];
    const body = bodyRef.current;
    if (!el || !body) return;
    body.scrollTo({ top: el.offsetTop - body.offsetTop - 8, behavior });
    setActiveId(id);
  };

  useEffect(() => {
    if (!initialChapter) return;
    const t = setTimeout(() => scrollToChapter(initialChapter, "auto"), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialChapter]);

  // Keep the active chapter visible in the table of contents (a sideways row on phones).
  useEffect(() => {
    const btn = tocRef.current?.querySelector(`[data-chapter="${activeId}"]`);
    btn?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  const handleScroll = () => {
    const body = bodyRef.current;
    if (!body) return;
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) {
      const last = visibleChapters[visibleChapters.length - 1];
      if (last) setActiveId(last.id);
      return;
    }
    const threshold = body.scrollTop + body.offsetTop + 40;
    let current = visibleChapters[0]?.id;
    for (const chapter of visibleChapters) {
      const el = chapterRefs.current[chapter.id];
      if (el && el.offsetTop <= threshold) current = chapter.id;
    }
    if (current) setActiveId(current);
  };

  return createPortal(
    <div
      className="tutorialOverlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="tutorialWindow" role="dialog" aria-modal="true" aria-labelledby="tutorial-title">
        <header className="tutorialHeader">
          <div className="tutorialHeader__titles">
            <h2 id="tutorial-title">Tutorial</h2>
            <p>Every page, every button, and what it does.</p>
          </div>
          <input
            type="search"
            className="tutorialSearch"
            placeholder="Search the guide…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search the guide"
          />
          <button type="button" className="tutorialClose" onClick={onClose} aria-label="Close tutorial" title="Close (Esc)">
            ×
          </button>
        </header>

        <div className="tutorialLayout">
          <nav className="tutorialToc" aria-label="Tutorial chapters" ref={tocRef}>
            {visibleChapters.map((chapter) => (
              <button
                key={chapter.id}
                type="button"
                data-chapter={chapter.id}
                className={`tutorialToc__item${activeId === chapter.id ? " is-active" : ""}`}
                aria-current={activeId === chapter.id ? "true" : undefined}
                onClick={() => scrollToChapter(chapter.id)}
              >
                {chapter.title}
              </button>
            ))}
          </nav>

          <div className="tutorialBody" ref={bodyRef} onScroll={handleScroll}>
            {visibleChapters.length === 0 ? (
              <p className="tutorialEmpty">Nothing in the guide matches “{query}”.</p>
            ) : null}
            {visibleChapters.map((chapter) => (
              <section
                key={chapter.id}
                className="tutorialChapter"
                ref={(el) => {
                  if (el) chapterRefs.current[chapter.id] = el;
                  else delete chapterRefs.current[chapter.id];
                }}
              >
                <h3 className="tutorialChapter__title">{chapter.title}</h3>
                {chapter.intro ? <p className="tutorialChapter__intro">{chapter.intro}</p> : null}
                {!q && chapter.steps?.length ? (
                  <div className="tutorialSteps">
                    <div className="tutorialSteps__label">Try it</div>
                    <ol>
                      {chapter.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                ) : null}
                {chapter.groups.map((group) => (
                  <div key={group.title} className="tutorialGroup">
                    <h4 className="tutorialGroup__title">{group.title}</h4>
                    <dl className="tutorialItems">
                      {group.items.map((item) => (
                        <div key={item.name} className="tutorialItem">
                          <dt>
                            <span className="tutorialItem__name">{item.name}</span>
                            {item.keys ? <kbd className="tutorialItem__keys">{item.keys}</kbd> : null}
                          </dt>
                          {item.desc ? <dd>{item.desc}</dd> : null}
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default TutorialGuide;
