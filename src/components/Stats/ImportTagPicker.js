import React, { useId, useMemo, useState } from "react";
import { getSharedTagFieldMeta, isMethodScopedTagFieldVisible } from "../TagBar/tagUtils";

// Tags that can be true of a whole session. What happened on one solve (its OLL, a pop) can't.
const IMPORT_TAG_FIELDS = ["CubeModel", "Method", "CrossColor", "TimerInput", "Custom1", "Custom2", "Custom3", "Custom4", "Custom5"];

export function importTagFields(tagConfig) {
  const named = new Set((tagConfig?.CustomSlots || []).filter((slot) => String(slot?.label || "").trim()).map((slot) => slot.slot));
  const meta = new Map(getSharedTagFieldMeta(tagConfig).map((item) => [item.field, item]));
  return IMPORT_TAG_FIELDS.filter((field) => !field.startsWith("Custom") || named.has(field))
    .map((field) => meta.get(field))
    .filter(Boolean);
}

/**
 * Picks tags as chips: choose a tag, choose or type its value, Add.
 * `optionsFor(field)` gives the values already in use for a field.
 */
export default function ImportTagPicker({ tags, onChange, tagConfig, optionsFor, event = "", exclude = [], disabled = false, label }) {
  const listID = useId();
  const fields = useMemo(
    () => importTagFields(tagConfig).filter(({ field }) => !exclude.includes(field) && isMethodScopedTagFieldVisible(field, {}, event)),
    [tagConfig, exclude, event]
  );
  const [picked, setPicked] = useState("");
  const [value, setValue] = useState("");
  const field = fields.some((item) => item.field === picked) ? picked : fields[0]?.field || "";
  const labelOf = (name) => importTagFields(tagConfig).find((item) => item.field === name)?.label || name;

  const add = () => {
    const next = value.trim();
    if (!field || !next) return;
    onChange({ ...tags, [field]: next });
    setValue("");
  };
  const remove = (name) => {
    const next = { ...tags };
    delete next[name];
    onChange(next);
  };

  const chosen = Object.entries(tags).filter(([, v]) => v);
  return (
    <div className="importTags">
      {chosen.length > 0 ? (
        <div className="importTagChips">
          {chosen.map(([name, v]) => (
            <span key={name} className="importTagChip">
              {labelOf(name)}: <b>{v}</b>
              <button type="button" onClick={() => remove(name)} disabled={disabled} aria-label={`Remove ${labelOf(name)} ${v}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="importTagAdd">
        <select value={field} onChange={(e) => { setPicked(e.target.value); setValue(""); }} disabled={disabled} aria-label={`${label}: tag`}>
          {fields.map((item) => (
            <option key={item.field} value={item.field}>{item.label}</option>
          ))}
        </select>
        <input
          type="text"
          value={value}
          list={listID}
          maxLength={60}
          placeholder="Choose or type a value"
          aria-label={`${label}: value`}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <datalist id={listID}>
          {optionsFor(field, event).map((option) => <option key={option} value={option} />)}
        </datalist>
        <button type="button" className="importSecondary" onClick={add} disabled={disabled || !value.trim()}>
          Add tag
        </button>
      </div>
    </div>
  );
}
