// src/components/Offline/PracticeSaveModal.js
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { formatTime } from "../TimeList/TimeUtils";
import "../TimeList/TimeItem.css";
import "./OfflineSolvesModal.css";

const solveKey = (solve, index) => String(solve?.solveRef || `idx-${index}`);

/**
 * Shown when leaving practice mode with solves on the board. Lists the
 * practice times and lets the user save them all to a session, pick which
 * ones to save (the rest are discarded), or discard everything. Shares the
 * offline-solves popup's look.
 */
export default function PracticeSaveModal({
  solves = [],
  sessionOptions = [],
  targetSession,
  onTargetSessionChange,
  onSave,
  onDiscard,
  onCancel,
}) {
  const [selectMode, setSelectMode] = useState(false);
  const [pickedKeys, setPickedKeys] = useState(() => new Set());
  const [saving, setSaving] = useState(false);

  const keyed = useMemo(
    () => (solves || []).map((solve, index) => ({ solve, key: solveKey(solve, index) })),
    [solves]
  );
  const pickedSolves = keyed.filter((k) => pickedKeys.has(k.key)).map((k) => k.solve);
  const allPicked = keyed.length > 0 && keyed.every((k) => pickedKeys.has(k.key));

  // Keep Escape / Space from reaching the timer underneath.
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (saving) return;
        if (selectMode) {
          setSelectMode(false);
          setPickedKeys(new Set());
        } else {
          onCancel?.();
        }
        return;
      }
      const tag = String(event.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (event.code === "Space") event.stopPropagation();
    };
    const onKeyUp = (event) => {
      if (event.code === "Space") event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [selectMode, saving, onCancel]);

  const toggle = (key) =>
    setPickedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const save = async (list) => {
    if (saving || !list.length) return;
    setSaving(true);
    try {
      await onSave?.(list);
    } finally {
      setSaving(false);
    }
  };

  const count = keyed.length;

  // The current target always has an option, even before sessions load.
  const destinationOptions = sessionOptions.some((opt) => opt.id === targetSession)
    ? sessionOptions
    : [
        { id: targetSession, name: targetSession === "main" ? "Main" : targetSession },
        ...sessionOptions,
      ];

  const modal = (
    <div
      className="offline-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel?.();
      }}
    >
      <div className="offline-modal__content">
        <div className="offline-modal__header">
          <div>
            <h3 className="offline-modal__title">Save practice solves?</h3>
            <p className="offline-modal__subtitle">
              {count} practice solve{count === 1 ? "" : "s"}.{" "}
              {selectMode
                ? "Click times to pick which ones to save - the rest are discarded."
                : "Save them all to a session, choose which ones to keep, or discard them."}
            </p>
          </div>
          <button
            type="button"
            className="offline-modal__close"
            onClick={onCancel}
            disabled={saving}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="offline-modal__groups">
          <div className="offline-modal__group">
            <div className="offline-modal__group-header">
              <span className="offline-modal__group-count">Save to</span>
              <div className="offline-modal__destination">
                <select
                  aria-label="Session"
                  value={targetSession}
                  disabled={saving}
                  onChange={(e) => onTargetSessionChange?.(e.target.value)}
                >
                  {destinationOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="offline-modal__times">
              {keyed.map(({ solve, key }) => {
                const picked = selectMode && pickedKeys.has(key);
                return (
                  <div
                    key={key}
                    className={`TimeItem current-five offline-modal__time${
                      selectMode ? " offline-modal__time--selectable" : ""
                    }${picked ? " offline-modal__time--picked" : ""}`}
                    role={selectMode ? "checkbox" : undefined}
                    aria-checked={selectMode ? picked : undefined}
                    onClick={() => {
                      if (selectMode && !saving) toggle(key);
                    }}
                  >
                    {formatTime(solve?.rawTimeMs ?? solve?.time, false, solve?.penalty)}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {selectMode ? (
          <div className="offline-modal__footer">
            <button
              type="button"
              className="offline-modal__btn"
              onClick={() => {
                setSelectMode(false);
                setPickedKeys(new Set());
              }}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="offline-modal__btn"
              onClick={() =>
                setPickedKeys(allPicked ? new Set() : new Set(keyed.map((k) => k.key)))
              }
              disabled={saving}
            >
              {allPicked ? "Select none" : "Select all"}
            </button>
            <span className="offline-modal__footer-spacer" />
            <button
              type="button"
              className="offline-modal__btn offline-modal__btn--primary"
              onClick={() => save(pickedSolves)}
              disabled={saving || !pickedSolves.length}
            >
              {saving ? "Saving…" : `Save selected (${pickedSolves.length})`}
            </button>
          </div>
        ) : (
          <div className="offline-modal__footer">
            <button
              type="button"
              className="offline-modal__btn offline-modal__btn--danger"
              onClick={onDiscard}
              disabled={saving}
            >
              Don't save
            </button>
            <span className="offline-modal__footer-spacer" />
            <button
              type="button"
              className="offline-modal__btn"
              onClick={() => setSelectMode(true)}
              disabled={saving || !count}
            >
              Choose solves
            </button>
            <button
              type="button"
              className="offline-modal__btn offline-modal__btn--primary"
              onClick={() => save(keyed.map((k) => k.solve))}
              disabled={saving || !count}
            >
              {saving ? "Saving…" : "Save all"}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return modal;
  return createPortal(modal, document.body);
}
