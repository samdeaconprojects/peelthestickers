import React, { useEffect, useMemo, useRef, useState } from "react";
import { STEP_BAR_LABEL_SETTINGS } from "../Timer/SolveStepBar";
import "./Settings.css";
import { useSettings } from "../../contexts/SettingsContext";
import {
  AVERAGE_TRIM_PERCENT,
  MEAN_DNF_TOLERANCE_PERCENT,
  getTrimCountForWindow,
  getMeanDnfToleranceForWindow,
} from "../TimeList/TimeUtils";
import { useDbStatus } from "../../contexts/DbStatusContext";
import { getUser } from "../../services/getUser";
import { updateUser } from "../../services/updateUser";
import { getSessions } from "../../services/getSessions";
import { syncWcaImport } from "../../services/syncWcaImport";
import { recomputeSessionStats } from "../../services/recomputeSessionStats";
import { recomputeEventStats } from "../../services/recomputeEventStats";
import { recomputeTagStats } from "../../services/recomputeTagStats";
import {
  HOME_STAT_COLOR_SCHEME_OPTIONS,
  getHomeStatMetricOptions,
  HOME_STAT_CHART_TYPE_OPTIONS,
  HOME_STAT_LINE_GROUP_OPTIONS,
  HOME_STAT_SLOT_META,
  HOME_STAT_SLOT_ORDER,
  HOME_STAT_SUMMARY_LAYOUT_OPTIONS,
  HOME_STAT_SUMMARY_SURFACE_OPTIONS,
  normalizeHomeStatsSlots,
} from "../HomeStats/homeStatsConfig";
import {
  getTagColorMapForEvent,
  MISHAP_OPTIONS,
  normalizeTagColorCatalog,
} from "../TagBar/tagUtils";
import {
  EVENT_KEYBINDING_LABELS,
  PAGE_KEYBINDING_LABELS,
  SOLVE_KEYBINDING_LABELS,
  UI_KEYBINDING_LABELS,
  formatShortcutForDisplay,
  getPrimaryModifierLabel,
} from "../../utils/keybindings";
import AccountEmailSettings from "../Account/AccountEmailSettings";
import CubeColorSettings from "./CubeColorSettings";
import StackmatInputSettings from "./StackmatInputSettings";
import {
  GAN_TIMER_INPUT,
  QIYI_TIMER_INPUT,
  STACKMAT_INPUT,
  getTimerDevice,
} from "../../smart/timerDevices";
import TutorialGuide from "./TutorialGuide";
import { PROFILE_EVENT_OPTIONS } from "../Onboarding/OnboardingModal";
import settingsIcon from "../../assets/SettingsOrange.svg";

// Quick-pick profile colours; "Custom" opens the full colour picker for anything else.
const PROFILE_COLOR_PRESETS = [
  { value: "#0E171D", label: "Default" },
  { value: "#2EC4B6", label: "Teal" },
  { value: "#50B6FF", label: "Sky" },
  { value: "#22D3EE", label: "Cyan" },
  { value: "#7C8CFF", label: "Indigo" },
  { value: "#C084FC", label: "Purple" },
  { value: "#FB7185", label: "Pink" },
  { value: "#FF6B6B", label: "Red" },
  { value: "#F2994A", label: "Orange" },
  { value: "#F2C94C", label: "Yellow" },
  { value: "#A3E635", label: "Lime" },
  { value: "#6EE7B7", label: "Mint" },
  { value: "#9CA3AF", label: "Gray" },
  { value: "#FFFFFF", label: "White" },
];

function formatDateFounded(raw) {
  if (!raw) return "—";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return String(raw);
  return date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function ProfileColorPicker({ value, onChange }) {
  const current = String(value || "").toUpperCase();
  const isPreset = PROFILE_COLOR_PRESETS.some((preset) => preset.value === current);
  return (
    <div className="profileColorPicker" role="radiogroup" aria-label="Profile colour">
      {PROFILE_COLOR_PRESETS.map((preset) => (
        <button
          key={preset.value}
          type="button"
          role="radio"
          aria-checked={current === preset.value}
          aria-label={preset.label}
          title={preset.label}
          className={`profileColorSwatch${current === preset.value ? " is-selected" : ""}`}
          style={{ background: preset.value }}
          onClick={() => onChange(preset.value)}
        />
      ))}
      <span
        className={`profileColorSwatch profileColorSwatch--custom${!isPreset && current ? " is-selected" : ""}`}
        title="Pick any colour"
        style={!isPreset && current ? { background: current } : undefined}
      >
        <input
          type="color"
          value={/^#[0-9A-F]{6}$/.test(current) ? current.toLowerCase() : "#0e171d"}
          onChange={(e) => onChange(e.target.value)}
          aria-label="Pick any colour"
        />
        {!isPreset && current ? null : <span aria-hidden="true">+</span>}
      </span>
      <span className="profileColorValue">{current || "—"}</span>
    </div>
  );
}

// Derived from the live trim rule rather than hardcoded, so the table shown to users can
// never drift from what calculateAverage actually does. Mo3 is a straight mean.
const AVERAGE_TRIM_ROWS = [
  { label: "Mo3", size: 3, mean: true },
  { label: "Ao5", size: 5 },
  { label: "Ao12", size: 12 },
  { label: "Ao25", size: 25 },
  { label: "Ao50", size: 50 },
  { label: "Ao100", size: 100 },
  { label: "Ao1000", size: 1000 },
].map(({ label, size, mean }) => {
  const trim = mean ? 0 : getTrimCountForWindow(size);
  return { label, trim, counted: size - trim * 2 };
});

// Best means are stored for these windows in both variants; the setting picks which
// one is read. Mo3 is omitted because it is WCA-strict and has no tolerant variant.
const MEAN_DNF_ROWS = [5, 12, 25, 50, 100, 1000].map((size) => ({
  label: `Mo${size}`,
  size,
  tolerated: getMeanDnfToleranceForWindow(size),
}));

const WCA_IMPORT_EVENT_OPTIONS = [
  { code: "222", label: "2x2" },
  { code: "333", label: "3x3" },
  { code: "444", label: "4x4" },
  { code: "555", label: "5x5" },
  { code: "666", label: "6x6" },
  { code: "777", label: "7x7" },
  { code: "333OH", label: "3x3 OH" },
  { code: "333BLD", label: "3x3 BLD" },
  { code: "444BLD", label: "4x4 BLD" },
  { code: "555BLD", label: "5x5 BLD" },
  { code: "CLOCK", label: "Clock" },
  { code: "MEGAMINX", label: "Megaminx" },
  { code: "PYRAMINX", label: "Pyraminx" },
  { code: "SKEWB", label: "Skewb" },
  { code: "SQ1", label: "Square-1" },
];

const SCRAMBLE_MODE_OPTIONS = [
  { value: "random-state", label: "Random State (default)" },
  { value: "legacy", label: "Legacy" },
];

const NAVIGATION_ARROW_STYLE_OPTIONS = [
  { value: "scramble", label: "Scramble arrows" },
  { value: "classic", label: "Classic triangles" },
];

const HOME_PUZZLE_SVG_VIEW_OPTIONS = [
  { value: "3d", label: "3D cube" },
  { value: "net", label: "Cube map (flat)" },
];

const TIMER_SIZE_OPTIONS = [
  { value: "small", label: "Small" },
  { value: "normal", label: "Normal" },
  { value: "large", label: "Large" },
];

const TIMER_FONT_OPTIONS = [
  { value: "default", label: "Default" },
  { value: "digital", label: "Digital" },
];

const DEFAULT_TAG_CONFIG = {
  Fixed: {
    CubeModel: { label: "Cube Model", options: [] },
    CrossColor: {
      label: "Start Color",
      options: ["White", "Yellow", "Red", "Orange", "Blue", "Green"],
    },
    Method: {
      label: "Method",
      options: ["CFOP", "Roux", "Redux", "Yau", "Hoya", "ZZ", "Petrus", "LBL", "Other"],
    },
    Parity_OLL: {
      label: "OLL Parity",
      options: ["Yes"],
    },
    Parity_PLL: {
      label: "PLL Parity",
      options: ["Yes"],
    },
    Parity_Edge: {
      label: "Edge Parity",
      options: ["Yes"],
    },
    Mishap: {
      label: "Mishap",
      options: MISHAP_OPTIONS,
    },
    Alg_OLL: {
      label: "OLL",
      options: ["Skip", ...Array.from({ length: 57 }, (_, index) => `OLL #${index + 1}`)],
    },
    Alg_PLL: {
      label: "PLL",
      options: [
        "Skip",
        "Aa Perm",
        "Ab Perm",
        "E Perm",
        "H Perm",
        "Ua Perm",
        "Ub Perm",
        "Z Perm",
        "F Perm",
        "Ga Perm",
        "Gb Perm",
        "Gc Perm",
        "Gd Perm",
        "Ja Perm",
        "Jb Perm",
        "Na Perm",
        "Nb Perm",
        "Ra Perm",
        "Rb Perm",
        "T Perm",
        "V Perm",
        "Y Perm",
      ],
    },
    Alg_CMLL: {
      label: "CMLL",
      options: ["Skip"],
    },
    Alg_CLL: {
      label: "CLL",
      options: ["Skip"],
    },
    TimerInput: {
      label: "Timer Input",
      options: ["Keyboard", "Type", "Stackmat Timer", "GAN Timer", "QiYi Timer", "Smart Cube"],
    },
    SolveSource: {
      label: "Solve Source",
      options: ["Standard", "Practice", "Shared", "Relay", "Import", "SmartCube", "WCA", "Custom Load"],
    },
  },
  CustomSlots: [
    { slot: "Custom1", label: "", options: [] },
    { slot: "Custom2", label: "", options: [] },
    { slot: "Custom3", label: "", options: [] },
    { slot: "Custom4", label: "", options: [] },
    { slot: "Custom5", label: "", options: [] },
  ],
};

const RECOMPUTE_SCOPE_OPTIONS = [
  { value: "session", label: "Session" },
  { value: "event", label: "All Sessions In Event" },
  { value: "tag", label: "Tag Scope" },
];

const TAG_KEY_OPTIONS = [
  { value: "SolveSource", label: "Solve Source" },
  { value: "CubeModel", label: "Cube Model" },
  { value: "CrossColor", label: "Start Color" },
  { value: "Method", label: "Method" },
  { value: "Parity_OLL", label: "OLL Parity" },
  { value: "Parity_PLL", label: "PLL Parity" },
  { value: "Parity_Edge", label: "Edge Parity" },
  { value: "Mishap", label: "Mishap" },
  { value: "Alg_OLL", label: "OLL" },
  { value: "Alg_PLL", label: "PLL" },
  { value: "Alg_CMLL", label: "CMLL" },
  { value: "Alg_CLL", label: "CLL" },
  { value: "TimerInput", label: "Timer Input" },
  { value: "Custom1", label: "Custom 1" },
  { value: "Custom2", label: "Custom 2" },
  { value: "Custom3", label: "Custom 3" },
  { value: "Custom4", label: "Custom 4" },
  { value: "Custom5", label: "Custom 5" },
];

const CUBE_MODEL_GROUPS = [
  { key: "222", label: "2x2", aliases: ["222"], color: "#ff8c69" },
  {
    key: "333",
    label: "3x3 Family",
    aliases: ["333", "333OH", "333BLD", "333FM", "333FT", "MBLD", "333MBLD"],
    color: "#2EC4B6",
  },
  { key: "444", label: "4x4 Family", aliases: ["444", "444BLD"], color: "#50B6FF" },
  { key: "555", label: "5x5 Family", aliases: ["555", "555BLD"], color: "#f2c94c" },
  { key: "666", label: "6x6", aliases: ["666"], color: "#f2994a" },
  { key: "777", label: "7x7", aliases: ["777"], color: "#c084fc" },
  { key: "CLOCK", label: "Clock", aliases: ["CLOCK"], color: "#7c8cff" },
  { key: "MEGAMINX", label: "Megaminx", aliases: ["MEGAMINX"], color: "#6ee7b7" },
  { key: "PYRAMINX", label: "Pyraminx", aliases: ["PYRAMINX"], color: "#fb7185" },
  { key: "SKEWB", label: "Skewb", aliases: ["SKEWB"], color: "#22d3ee" },
  { key: "SQ1", label: "Square-1", aliases: ["SQ1"], color: "#a3e635" },
  { key: "FMC", label: "Fewest Moves", aliases: ["FMC"], color: "#ffd166" },
  { key: "OTHER", label: "Other / Shared", aliases: [], color: "#9ca3af" },
];

// Tabs at the top of the modal only jump within the single scrolling list; every
// section stays rendered so nothing is hidden behind a tab.
const SETTINGS_SECTIONS = [
  { id: "appearance", tab: "Appearance" },
  { id: "timer", tab: "Timer" },
  { id: "layout", tab: "Layout" },
  { id: "averages", tab: "Averages" },
  { id: "overlays", tab: "Overlays" },
  { id: "keys", tab: "Keys" },
  { id: "account", tab: "Account", requiresUser: true },
  { id: "profile", tab: "Profile" },
  { id: "privacy", tab: "Privacy", requiresUser: true },
  { id: "wca", tab: "WCA" },
  { id: "tags", tab: "Tags" },
  { id: "stats", tab: "Stats", requiresUser: true },
];

// Mirrors server/lib/visibility.js PRIVACY_SECTIONS; the server re-validates.
const PRIVACY_ROWS = [
  {
    key: "search",
    label: "Find me in search",
    hint: "Who sees you in search results. Someone who already knows your exact username can still open your profile card.",
    defaultAudience: "public",
    privateLabel: "No one",
  },
  {
    key: "profileStats",
    label: "Profile stats",
    hint: "The stat cards you chose for your profile page.",
    defaultAudience: "public",
  },
  { key: "posts", label: "Posts", hint: "Your posts and solve shares.", defaultAudience: "public" },
  {
    key: "fullStats",
    label: "Full stats",
    hint: "Your whole stats page, as you see it. People on your share list always can.",
    defaultAudience: "private",
    privateLabel: "Shared only",
  },
  {
    key: "friendsList",
    label: "Followers & following",
    hint: "Who follows you and who you follow.",
    defaultAudience: "public",
  },
  {
    key: "liveRoom",
    label: "Live room",
    hint: "Seeing and joining your live room.",
    defaultAudience: "followers",
  },
  {
    key: "messages",
    label: "Message me",
    hint: "Who can start a chat with you or add you to a group chat. Chats you already have keep working.",
    defaultAudience: "public",
    privateLabel: "No one",
  },
  {
    key: "comments",
    label: "Comment on my posts",
    hint: "They also need to be able to see the post.",
    defaultAudience: "public",
  },
  {
    key: "groups",
    label: "My groups",
    hint: "The public groups you're in. Private groups only ever show to people in them. What you post in a public group is visible to everyone.",
    defaultAudience: "followers",
  },
  { key: "wcaID", label: "WCA ID", hint: "On your profile, and finding you by it in search.", defaultAudience: "public" },
  { key: "cubes", label: "Cube collection", hint: "The cubes you list on your profile.", defaultAudience: "public" },
];

const PRIVACY_VERSION = 2;

function normalizePrivacyForUi(privacy) {
  const useSaved = privacy && typeof privacy === "object" && privacy.Version === PRIVACY_VERSION;
  const out = { Version: PRIVACY_VERSION };
  for (const row of PRIVACY_ROWS) {
    const saved = useSaved ? String(privacy[row.key] || "") : "";
    out[row.key] = ["public", "followers", "friends", "private"].includes(saved)
      ? saved
      : row.defaultAudience;
  }
  return out;
}

function normalizeCrossColorLabel(label) {
  const value = String(label || "").trim();
  if (!value || value === "Cross Color") return "Start Color";
  return value;
}

function cleanArrayInput(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getCubeModelGroupOptions(tagConfig, groupKey) {
  const byEvent = tagConfig?.Fixed?.CubeModel?.optionsByEvent || {};
  return Array.isArray(byEvent?.[groupKey]) ? byEvent[groupKey] : [];
}

// Renders a <select>-style control as a row of pill buttons. Accepts the same
// <option> children and calls onChange with a { target: { value } } shape so the
// existing select handlers work unchanged.
function SettingsChoice({ value, onChange, disabled, children }) {
  const options = React.Children.toArray(children)
    .filter((child) => React.isValidElement(child))
    .map((child) => ({
      value: String(child.props.value),
      label: child.props.children,
    }));
  const current = String(value ?? "");

  return (
    <div
      className={`settingsChoice${disabled ? " settingsChoice--disabled" : ""}`}
      role="radiogroup"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={current === option.value}
          className={`settingsChoice__option${
            current === option.value ? " settingsChoice__option--selected" : ""
          }`}
          disabled={disabled}
          onClick={() => {
            if (current !== option.value) onChange?.({ target: { value: option.value } });
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function CubeCollectionCardEditor({
  title,
  meta,
  options = [],
  tagColors = {},
  onAddOption,
  onRemoveOption,
}) {
  const [draft, setDraft] = useState("");

  const handleAdd = () => {
    const values = cleanArrayInput(draft);
    if (!values.length) return;
    values.forEach((value) => onAddOption?.(value));
    setDraft("");
  };

  return (
    <div className="settingsCubeCollectionCard">
      <div className="settingsCubeCollectionTitleRow">
        <div className="settingsCubeCollectionTitleBlock">
          <div className="settingsCubeCollectionTitle">{title}</div>
          <div className="settingsCubeCollectionMeta">{meta}</div>
        </div>
      </div>

      <div className="settingsCubeCollectionPills">
        {options.length ? (
          options.map((option) => (
            <button
              key={`${title}-${option}`}
              type="button"
              className="settingsCubeCollectionPill"
              style={
                tagColors?.[option]
                  ? {
                      "--cube-model-pill-color": tagColors[option],
                      "--cube-model-pill-bg": `${tagColors[option]}22`,
                    }
                  : undefined
              }
              onClick={() => onRemoveOption?.(option)}
              title={`Remove ${option}`}
            >
              <span className="settingsCubeCollectionPillText">{option}</span>
              <span className="settingsCubeCollectionPillRemove" aria-hidden="true">
                x
              </span>
            </button>
          ))
        ) : (
          <div className="settingsCubeCollectionEmpty">No models added yet</div>
        )}
      </div>

      <div className="settingsCubeCollectionInputRow">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="Add model names"
        />
        <button
          type="button"
          className="settingsCubeCollectionAddBtn"
          onClick={handleAdd}
        >
          Add
        </button>
      </div>
    </div>
  );
}

function normalizeTagConfig(input) {
  const cfg = input && typeof input === "object" ? input : {};
  const fixed = cfg.Fixed || {};
  const customSlots = Array.isArray(cfg.CustomSlots) ? cfg.CustomSlots : [];

  return {
    Fixed: {
      CubeModel: {
        label: fixed?.CubeModel?.label || "Cube Model",
        options: Array.isArray(fixed?.CubeModel?.options) ? fixed.CubeModel.options : [],
        optionsByEvent:
          fixed?.CubeModel?.optionsByEvent && typeof fixed.CubeModel.optionsByEvent === "object"
            ? Object.fromEntries(
                CUBE_MODEL_GROUPS.map((group) => [
                  group.key,
                  Array.isArray(fixed.CubeModel.optionsByEvent?.[group.key])
                    ? fixed.CubeModel.optionsByEvent[group.key]
                    : [],
                ])
              )
            : Object.fromEntries(CUBE_MODEL_GROUPS.map((group) => [group.key, []])),
      },
      CrossColor: {
        label: normalizeCrossColorLabel(fixed?.CrossColor?.label),
        options: Array.isArray(fixed?.CrossColor?.options)
          ? fixed.CrossColor.options
          : ["White", "Yellow", "Red", "Orange", "Blue", "Green"],
      },
      Method: {
        label: fixed?.Method?.label || "Method",
        options: Array.isArray(fixed?.Method?.options)
          ? fixed.Method.options
          : DEFAULT_TAG_CONFIG.Fixed.Method.options,
      },
      Parity_OLL: {
        label: fixed?.Parity_OLL?.label || "OLL Parity",
        options: Array.isArray(fixed?.Parity_OLL?.options)
          ? fixed.Parity_OLL.options
          : DEFAULT_TAG_CONFIG.Fixed.Parity_OLL.options,
      },
      Parity_PLL: {
        label: fixed?.Parity_PLL?.label || "PLL Parity",
        options: Array.isArray(fixed?.Parity_PLL?.options)
          ? fixed.Parity_PLL.options
          : DEFAULT_TAG_CONFIG.Fixed.Parity_PLL.options,
      },
      Parity_Edge: {
        label: fixed?.Parity_Edge?.label || "Edge Parity",
        options: Array.isArray(fixed?.Parity_Edge?.options)
          ? fixed.Parity_Edge.options
          : DEFAULT_TAG_CONFIG.Fixed.Parity_Edge.options,
      },
      Mishap: {
        label: fixed?.Mishap?.label || "Mishap",
        options: Array.isArray(fixed?.Mishap?.options)
          ? fixed.Mishap.options
          : DEFAULT_TAG_CONFIG.Fixed.Mishap.options,
      },
      Alg_OLL: {
        label: fixed?.Alg_OLL?.label || "OLL",
        options: Array.isArray(fixed?.Alg_OLL?.options)
          ? fixed.Alg_OLL.options
          : DEFAULT_TAG_CONFIG.Fixed.Alg_OLL.options,
      },
      Alg_PLL: {
        label: fixed?.Alg_PLL?.label || "PLL",
        options: Array.isArray(fixed?.Alg_PLL?.options)
          ? fixed.Alg_PLL.options
          : DEFAULT_TAG_CONFIG.Fixed.Alg_PLL.options,
      },
      Alg_CMLL: {
        label: fixed?.Alg_CMLL?.label || "CMLL",
        options: Array.isArray(fixed?.Alg_CMLL?.options)
          ? fixed.Alg_CMLL.options
          : DEFAULT_TAG_CONFIG.Fixed.Alg_CMLL.options,
      },
      Alg_CLL: {
        label: fixed?.Alg_CLL?.label || "CLL",
        options: Array.isArray(fixed?.Alg_CLL?.options)
          ? fixed.Alg_CLL.options
          : DEFAULT_TAG_CONFIG.Fixed.Alg_CLL.options,
      },
      TimerInput: {
        label: fixed?.TimerInput?.label || "Timer Input",
        options: Array.isArray(fixed?.TimerInput?.options)
          ? fixed.TimerInput.options
          : ["Keyboard", "Type", "Stackmat Timer", "GAN Timer", "QiYi Timer", "Smart Cube"],
      },
      SolveSource: {
        label: fixed?.SolveSource?.label || "Solve Source",
        options: Array.isArray(fixed?.SolveSource?.options)
          ? fixed.SolveSource.options
          : ["Standard", "Practice", "Shared", "Relay", "Import", "SmartCube", "WCA", "Custom Load"],
      },
    },
    CustomSlots: Array.from({ length: 5 }, (_, i) => {
      const existing = customSlots[i] || {};
      return {
        slot: `Custom${i + 1}`,
        label: existing?.label || "",
        options: Array.isArray(existing?.options) ? existing.options : [],
      };
    }),
  };
}

function mergeCubeModelCatalogIntoTagConfig(tagConfig, tagCatalog) {
  const normalized = normalizeTagConfig(tagConfig);
  const safeCatalog = tagCatalog && typeof tagCatalog === "object" ? tagCatalog : {};
  const byEvent = safeCatalog.ByEvent && typeof safeCatalog.ByEvent === "object" ? safeCatalog.ByEvent : {};
  const globalCubeModels = Array.isArray(safeCatalog?.Global?.CubeModel)
    ? safeCatalog.Global.CubeModel.map((value) => String(value || "").trim()).filter(Boolean)
    : [];

  const nextOptionsByEvent = Object.fromEntries(
    CUBE_MODEL_GROUPS.map((group) => {
      const scopedKeys = Array.from(new Set([group.key, ...(group.aliases || [])]));
      const merged = Array.from(
        new Set(
          [
            ...(normalized?.Fixed?.CubeModel?.optionsByEvent?.[group.key] || []),
            ...(group.key === "OTHER" ? globalCubeModels : []),
            ...scopedKeys.flatMap((eventKey) =>
              Array.isArray(byEvent?.[eventKey]?.CubeModel)
                ? byEvent[eventKey].CubeModel.map((value) => String(value || "").trim()).filter(Boolean)
                : []
            ),
          ].filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b));

      return [group.key, merged];
    })
  );

  return {
    ...normalized,
    Fixed: {
      ...normalized.Fixed,
      CubeModel: {
        ...normalized.Fixed.CubeModel,
        options: Array.from(
          new Set(CUBE_MODEL_GROUPS.flatMap((group) => nextOptionsByEvent[group.key] || []))
        ).sort((a, b) => a.localeCompare(b)),
        optionsByEvent: nextOptionsByEvent,
      },
    },
  };
}

function normalizeSmartCubeProviderForUi() {
  return "auto";
}

function normalizeScrambleModeForUi(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return raw === "legacy" ? "legacy" : "random-state";
}

function normalizeNavigationArrowStyleForUi(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return raw === "classic" ? "classic" : "scramble";
}

function normalizeStatsSummaryLayoutForUi() {
  return "row";
}

function Settings({
  userID,
  onClose,
  onProfileUpdate,
  onSignOut,
  statsContext = null,
  onStatsRecompute,
  onStatsImport,
  onStatsExport,
  onSessionsRefresh,
  accountEmail = null,
  onAccountEmailChanged,
  initialSection = "",
  isAdmin = false,
  onOpenAdmin,
}) {
  const { settings, updateSettings, setAllSettings } = useSettings();
  const { runDb } = useDbStatus();
  const [statusMessage, setStatusMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingWca, setIsSyncingWca] = useState(false);
  const [wcaSyncSummary, setWcaSyncSummary] = useState("");
  const [sessionItems, setSessionItems] = useState([]);
  const [recomputeScope, setRecomputeScope] = useState("session");
  const [recomputeEvent, setRecomputeEvent] = useState("");
  const [recomputeSessionID, setRecomputeSessionID] = useState("main");
  const [recomputeTagKey, setRecomputeTagKey] = useState("SolveSource");
  const [recomputeTagValue, setRecomputeTagValue] = useState("WCA");
  const [recomputeBusy, setRecomputeBusy] = useState(false);
  const [recomputeMessage, setRecomputeMessage] = useState("");
  // null = closed; "" = open at the start; otherwise the chapter id to open at.
  const [tutorialChapter, setTutorialChapter] = useState(null);

  const [profileData, setProfileData] = useState({
    Name: "",
    Color: "#0E171D",
    ProfileEvent: "",
    ProfileScramble: "",
    ChosenStats: [],
    DateFounded: "",
    CubeCollection: [],
    WCAID: "",
    PrivateAccount: false,
    Privacy: normalizePrivacyForUi(null),
  });
  const [statsShareCount, setStatsShareCount] = useState(0);

  const [tagConfig, setTagConfig] = useState(DEFAULT_TAG_CONFIG);
  const [tagColorCatalog, setTagColorCatalog] = useState({ Global: {}, ByEvent: {} });

  // Settings-context values autosave from App.js, so only profile fields and tag config
  // need an explicit Save. Track a baseline of those to warn before closing unsaved.
  const [savedSnapshot, setSavedSnapshot] = useState(null);
  const captureBaselineRef = useRef(false);
  const [baselineToken, setBaselineToken] = useState(0);
  const [showUnsavedPrompt, setShowUnsavedPrompt] = useState(false);
  const currentSnapshot = useMemo(
    () => JSON.stringify({ profileData, tagConfig: normalizeTagConfig(tagConfig) }),
    [profileData, tagConfig]
  );
  const hasUnsavedChanges = savedSnapshot !== null && currentSnapshot !== savedSnapshot;

  useEffect(() => {
    if (!captureBaselineRef.current) return;
    captureBaselineRef.current = false;
    setSavedSnapshot(currentSnapshot);
  }, [currentSnapshot, baselineToken]);

  useEffect(() => {
    let cancelled = false;

    const fetchProfile = async () => {
      if (!userID) return;

      try {
        const user = await getUser(userID);
        if (cancelled || !user) return;

        if (user?.Settings && typeof user.Settings === "object") {
          const normalizedSettings = {
            ...user.Settings,
            smartCubeProvider: normalizeSmartCubeProviderForUi(
              user.Settings.smartCubeProvider
            ),
            scrambleMode: normalizeScrambleModeForUi(user.Settings.scrambleMode),
            navigationArrowStyle: normalizeNavigationArrowStyleForUi(
              user.Settings.navigationArrowStyle
            ),
            statsSummaryLayout: normalizeStatsSummaryLayoutForUi(
              user.Settings.statsSummaryLayout
            ),
          };
          setAllSettings(normalizedSettings);
        }

        const sessions = await getSessions(userID);
        if (!cancelled) setSessionItems(Array.isArray(sessions) ? sessions : []);

        captureBaselineRef.current = true;
        setBaselineToken((n) => n + 1);
        setProfileData({
          Name: user?.Name || "",
          Color: user?.Color || "#0E171D",
          ProfileEvent: user?.ProfileEvent || "",
          ProfileScramble: user?.ProfileScramble || "",
          ChosenStats: Array.isArray(user?.ChosenStats) ? user.ChosenStats : [],
          DateFounded: user?.DateFounded || "",
          CubeCollection: Array.isArray(user?.CubeCollection) ? user.CubeCollection : [],
          WCAID: user?.WCAID || "",
          PrivateAccount: user?.PrivateAccount === true,
          Privacy: normalizePrivacyForUi(user?.Privacy),
        });

        setStatsShareCount(
          Array.isArray(user?.StatsAllowedFriends) ? user.StatsAllowedFriends.length : 0
        );
        setTagConfig(mergeCubeModelCatalogIntoTagConfig(user?.TagConfig, user?.TagCatalog));
        setTagColorCatalog(normalizeTagColorCatalog(user?.TagColorCatalog));
      } catch (err) {
        console.error("Failed to fetch user profile:", err);
      }
    };

    fetchProfile();

    return () => {
      cancelled = true;
    };
  }, [userID, setAllSettings]);

  // Where closing leads: back to the page behind, or on to the admin metrics page.
  const leaveToAdminRef = useRef(false);
  const finishClose = () => {
    if (leaveToAdminRef.current) onOpenAdmin?.();
    else onClose();
  };
  const requestLeave = (toAdmin) => {
    leaveToAdminRef.current = toAdmin;
    if (hasUnsavedChanges) setShowUnsavedPrompt(true);
    else finishClose();
  };
  const requestClose = () => requestLeave(false);
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    const handleKey = (e) => {
      if (e.key !== "Escape") return;
      if (showUnsavedPrompt) setShowUnsavedPrompt(false);
      else requestCloseRef.current();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [showUnsavedPrompt]);

  const handleProfileChange = (key, value) => {
    setProfileData((prev) => ({ ...prev, [key]: value }));
  };

  const handlePrivacyChange = (key, audience) => {
    setProfileData((prev) => ({ ...prev, Privacy: { ...prev.Privacy, [key]: audience } }));
  };

  const setAllPrivacy = (audience) => {
    setProfileData((prev) => {
      const next = { ...prev.Privacy };
      for (const row of PRIVACY_ROWS) next[row.key] = audience;
      return { ...prev, Privacy: next };
    });
  };

  const handleCommaListChange = (key, value) => {
    handleProfileChange(key, cleanArrayInput(value));
  };

  const handleFixedOptionsChange = (field, value) => {
    const arr = cleanArrayInput(value);

    setTagConfig((prev) => ({
      ...prev,
      Fixed: {
        ...prev.Fixed,
        [field]: {
          ...(prev.Fixed?.[field] || {}),
          options: arr,
        },
      },
    }));
  };

  const addCubeModelToGroup = (groupKey, value) => {
    const nextValue = String(value || "").trim();
    if (!nextValue) return;

    setTagConfig((prev) => {
      const currentByGroup = Object.fromEntries(
        CUBE_MODEL_GROUPS.map((group) => [
          group.key,
          Array.isArray(prev?.Fixed?.CubeModel?.optionsByEvent?.[group.key])
            ? prev.Fixed.CubeModel.optionsByEvent[group.key]
            : [],
        ])
      );

      const nextGroupValues = Array.from(
        new Set([...(currentByGroup[groupKey] || []), nextValue])
      ).sort((a, b) => a.localeCompare(b));

      return {
        ...prev,
        Fixed: {
          ...prev.Fixed,
          CubeModel: {
            ...(prev.Fixed?.CubeModel || {}),
            options: Array.from(
              new Set(
                CUBE_MODEL_GROUPS.flatMap((group) =>
                  group.key === groupKey ? nextGroupValues : currentByGroup[group.key] || []
                )
              )
            ).sort((a, b) => a.localeCompare(b)),
            optionsByEvent: {
              ...(prev.Fixed?.CubeModel?.optionsByEvent || {}),
              [groupKey]: nextGroupValues,
            },
          },
        },
      };
    });
  };

  const removeCubeModelFromGroup = (groupKey, value) => {
    const target = String(value || "").trim();
    if (!target) return;

    setTagConfig((prev) => {
      const currentByGroup = Object.fromEntries(
        CUBE_MODEL_GROUPS.map((group) => [
          group.key,
          Array.isArray(prev?.Fixed?.CubeModel?.optionsByEvent?.[group.key])
            ? prev.Fixed.CubeModel.optionsByEvent[group.key]
            : [],
        ])
      );

      const nextGroupValues = (currentByGroup[groupKey] || []).filter((item) => item !== target);

      return {
        ...prev,
        Fixed: {
          ...prev.Fixed,
          CubeModel: {
            ...(prev.Fixed?.CubeModel || {}),
            options: Array.from(
              new Set(
                CUBE_MODEL_GROUPS.flatMap((group) =>
                  group.key === groupKey ? nextGroupValues : currentByGroup[group.key] || []
                )
              )
            ).sort((a, b) => a.localeCompare(b)),
            optionsByEvent: {
              ...(prev.Fixed?.CubeModel?.optionsByEvent || {}),
              [groupKey]: nextGroupValues,
            },
          },
        },
      };
    });
  };

  const handleCustomSlotChange = (index, patch) => {
    setTagConfig((prev) => {
      const nextSlots = Array.isArray(prev.CustomSlots) ? [...prev.CustomSlots] : [];
      const current = nextSlots[index] || {
        slot: `Custom${index + 1}`,
        label: "",
        options: [],
      };

      nextSlots[index] = {
        ...current,
        ...patch,
        slot: `Custom${index + 1}`,
      };

      return {
        ...prev,
        CustomSlots: nextSlots,
      };
    });
  };

  const handleWcaSessionChange = (eventCode, sessionID) => {
    updateSettings({
      wcaImportSessionByEvent: {
        ...(settings?.wcaImportSessionByEvent || {}),
        [eventCode]: String(sessionID || "main"),
      },
    });
  };

  const persistCurrentSettings = async (options = {}) => {
    const normalizedTagConfig = normalizeTagConfig(tagConfig);
    const normalizedSettingsToSave = {
      ...settings,
      smartCubeProvider: normalizeSmartCubeProviderForUi(settings.smartCubeProvider),
      scrambleMode: normalizeScrambleModeForUi(settings.scrambleMode),
      navigationArrowStyle: normalizeNavigationArrowStyleForUi(
        settings.navigationArrowStyle
      ),
    };

    const updates = {
      ...profileData,
      Settings: normalizedSettingsToSave,
      TagConfig: normalizedTagConfig,
    };

    const fresh = await runDb("Saving settings", () => updateUser(userID, updates), options);

    captureBaselineRef.current = true;
    setBaselineToken((n) => n + 1);
    setProfileData({
      Name: fresh?.Name || "",
      Color: fresh?.Color || "#0E171D",
      ProfileEvent: fresh?.ProfileEvent || "",
      ProfileScramble: fresh?.ProfileScramble || "",
      ChosenStats: Array.isArray(fresh?.ChosenStats) ? fresh.ChosenStats : [],
      DateFounded: fresh?.DateFounded || "",
      CubeCollection: Array.isArray(fresh?.CubeCollection) ? fresh.CubeCollection : [],
      WCAID: fresh?.WCAID || "",
      PrivateAccount: fresh?.PrivateAccount === true,
      Privacy: normalizePrivacyForUi(fresh?.Privacy),
    });

    if (fresh?.Settings && typeof fresh.Settings === "object") {
      const normalizedFreshSettings = {
        ...fresh.Settings,
        smartCubeProvider: normalizeSmartCubeProviderForUi(
          fresh.Settings.smartCubeProvider
        ),
        scrambleMode: normalizeScrambleModeForUi(fresh.Settings.scrambleMode),
        navigationArrowStyle: normalizeNavigationArrowStyleForUi(
          fresh.Settings.navigationArrowStyle
        ),
      };
      setAllSettings(normalizedFreshSettings);
    }

    setTagConfig(mergeCubeModelCatalogIntoTagConfig(fresh?.TagConfig, fresh?.TagCatalog));
    setTagColorCatalog(normalizeTagColorCatalog(fresh?.TagColorCatalog));
    onProfileUpdate?.(fresh);

    return fresh;
  };

  const saveAllChanges = async () => {
    if (!userID || isSaving) return;

    try {
      setIsSaving(true);
      await persistCurrentSettings();

      setStatusMessage("Settings saved.");
      setTimeout(() => setStatusMessage(""), 2200);
    } catch (err) {
      console.error("❌ Error updating settings/profile:", err);
      setStatusMessage("Failed to save settings.");
      setTimeout(() => setStatusMessage(""), 2200);
    } finally {
      setIsSaving(false);
    }
  };

  const saveAndClose = async () => {
    if (!userID || isSaving) return;
    try {
      setIsSaving(true);
      await persistCurrentSettings();
      setShowUnsavedPrompt(false);
      finishClose();
    } catch (err) {
      console.error("❌ Error updating settings/profile:", err);
      setShowUnsavedPrompt(false);
      setStatusMessage("Failed to save settings.");
      setTimeout(() => setStatusMessage(""), 2200);
    } finally {
      setIsSaving(false);
    }
  };

  const isTimerDevice = !!getTimerDevice(settings.timerInput);
  const isSmartCube = settings.timerInput === "GAN Cube";
  const isGanCube = isSmartCube;
  const scrambleMode = normalizeScrambleModeForUi(settings.scrambleMode);
  const navigationArrowStyle = normalizeNavigationArrowStyleForUi(
    settings.navigationArrowStyle
  );

  const customSlots = useMemo(
    () => (Array.isArray(tagConfig?.CustomSlots) ? tagConfig.CustomSlots : []),
    [tagConfig]
  );

  const homeStatSlots = useMemo(
    () => normalizeHomeStatsSlots(settings?.homeStatsSlots),
    [settings?.homeStatsSlots]
  );

  const homeStatsSolveLimit = Number(settings?.homeStatsSolveLimit ?? 50);
  const canShowStatsSection = !!statsContext?.isStatsRouteActive;
  const wcaLastSyncText = settings?.wcaImportLastSyncAt
    ? new Date(settings.wcaImportLastSyncAt).toLocaleString()
    : "Never";
  const wcaButtonLabel = settings?.wcaImportLastSyncAt ? "Refresh WCA Import" : "Connect WCA";
  const defaultWcaSolveSource = String(settings?.wcaImportSolveSource || "WCA").trim() || "WCA";
  const primaryModifierLabel = getPrimaryModifierLabel();

  const sessionOptionsByEvent = useMemo(() => {
    const grouped = {};

    for (const { code } of WCA_IMPORT_EVENT_OPTIONS) {
      const relevant = (sessionItems || []).filter(
        (item) => String(item?.Event || "").toUpperCase() === code
      );
      const unique = new Map();
      unique.set("main", { id: "main", label: "Main" });

      for (const item of relevant) {
        const id = String(item?.SessionID || "main");
        if (!id || unique.has(id)) continue;
        unique.set(id, {
          id,
          label: String(item?.SessionName || id),
        });
      }

      grouped[code] = Array.from(unique.values());
    }

    return grouped;
  }, [sessionItems]);

  const recomputeEventOptions = useMemo(() => {
    const labels = new Map(WCA_IMPORT_EVENT_OPTIONS.map((item) => [item.code, item.label]));
    const uniqueEvents = Array.from(
      new Set((sessionItems || []).map((item) => String(item?.Event || "").toUpperCase()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    return uniqueEvents.map((eventCode) => ({
      value: eventCode,
      label: labels.get(eventCode) || eventCode,
    }));
  }, [sessionItems]);

  const recomputeSessionOptions = useMemo(() => {
    if (!recomputeEvent) return [{ value: "main", label: "Main" }];
    return (sessionOptionsByEvent?.[recomputeEvent] || [{ id: "main", label: "Main" }]).map((option) => ({
      value: option.id,
      label: option.label,
    }));
  }, [recomputeEvent, sessionOptionsByEvent]);

  const recomputeTagValueOptions = useMemo(() => {
    if (recomputeTagKey === "SolveSource") {
      return tagConfig?.Fixed?.SolveSource?.options || DEFAULT_TAG_CONFIG.Fixed.SolveSource.options;
    }
    if (recomputeTagKey === "CubeModel") return tagConfig?.Fixed?.CubeModel?.options || [];
    if (recomputeTagKey === "CrossColor") {
      return tagConfig?.Fixed?.CrossColor?.options || DEFAULT_TAG_CONFIG.Fixed.CrossColor.options;
    }
    if (recomputeTagKey === "TimerInput") {
      return tagConfig?.Fixed?.TimerInput?.options || DEFAULT_TAG_CONFIG.Fixed.TimerInput.options;
    }
    if (recomputeTagKey === "Mishap") {
      return tagConfig?.Fixed?.Mishap?.options || DEFAULT_TAG_CONFIG.Fixed.Mishap.options;
    }

    const customSlot = customSlots.find((slot) => slot?.slot === recomputeTagKey);
    return Array.isArray(customSlot?.options) ? customSlot.options : [];
  }, [customSlots, recomputeTagKey, tagConfig]);

  useEffect(() => {
    if (recomputeEvent) return;
    const preferredEvent = String(statsContext?.eventCode || statsContext?.eventLabel || "").toUpperCase();
    if (preferredEvent && recomputeEventOptions.some((option) => option.value === preferredEvent)) {
      setRecomputeEvent(preferredEvent);
      return;
    }
    if (recomputeEventOptions[0]?.value) {
      setRecomputeEvent(recomputeEventOptions[0].value);
    }
  }, [recomputeEvent, recomputeEventOptions, statsContext?.eventCode, statsContext?.eventLabel]);

  useEffect(() => {
    if (!recomputeSessionOptions.some((option) => option.value === recomputeSessionID)) {
      setRecomputeSessionID(recomputeSessionOptions[0]?.value || "main");
    }
  }, [recomputeSessionID, recomputeSessionOptions]);

  useEffect(() => {
    if (!recomputeTagValueOptions.length) return;
    if (!recomputeTagValueOptions.includes(recomputeTagValue)) {
      setRecomputeTagValue(recomputeTagValueOptions[0]);
    }
  }, [recomputeTagValue, recomputeTagValueOptions]);

  const handleWcaSync = async () => {
    if (!userID || isSyncingWca) return;
    if (!String(profileData.WCAID || "").trim()) {
      setStatusMessage("Add your WCA ID first.");
      setTimeout(() => setStatusMessage(""), 2200);
      return;
    }

    try {
      setIsSyncingWca(true);
      setWcaSyncSummary("");

      await persistCurrentSettings({ showStatus: false });

      const result = await runDb("Syncing WCA import", () =>
        syncWcaImport(userID, {
          wcaID: profileData.WCAID,
          settings: {
            ...settings,
            wcaImportSolveSource: defaultWcaSolveSource,
            wcaImportSessionByEvent: settings?.wcaImportSessionByEvent || {},
          },
        })
      );

      if (result?.user) {
        onProfileUpdate?.(result.user);
      }

      const refreshedSessions = await getSessions(userID);
      setSessionItems(Array.isArray(refreshedSessions) ? refreshedSessions : []);
      onSessionsRefresh?.(refreshedSessions);

      const importedCount = Number(result?.importedSolveCount || 0);
      const importedEventCount = Number(result?.importedEventCount || 0);
      const skippedText = Array.isArray(result?.skippedEvents) && result.skippedEvents.length
        ? ` Skipped: ${result.skippedEvents.join(", ")}.`
        : "";

      const competitionCount = Number(result?.competitionCount || 0);
      const linkedCount = Number(result?.linkedSolveCount || 0);
      const competitionText = competitionCount
        ? ` ${competitionCount} competitions${linkedCount ? ` (linked ${linkedCount} earlier solves)` : ""}.`
        : "";

      setWcaSyncSummary(
        `Imported ${importedCount} solves across ${importedEventCount} events.${competitionText}${skippedText}`
      );
      setStatusMessage("WCA import finished.");
      setTimeout(() => setStatusMessage(""), 2200);
    } catch (err) {
      console.error("❌ Error syncing WCA import:", err);
      setWcaSyncSummary("");
      const rawMessage = String(err?.message || "WCA import failed.");
      const friendlyMessage = rawMessage.includes("Cannot POST /api/wca/import")
        ? "Backend is missing /api/wca/import. Restart or redeploy the server."
        : rawMessage;
      setStatusMessage(`${friendlyMessage}`);
      setTimeout(() => setStatusMessage(""), 3200);
    } finally {
      setIsSyncingWca(false);
    }
  };

  const updateHomeStatSlot = (slotKey, patch) => {
    const nextSlots = {
      ...homeStatSlots,
      [slotKey]: {
        ...homeStatSlots[slotKey],
        ...patch,
      },
    };
    updateSettings({ homeStatsSlots: nextSlots });
  };

  const handleManualRecompute = async () => {
    if (!userID || !recomputeEvent || recomputeBusy) return;

    const selectedSessionLabel =
      recomputeSessionOptions.find((option) => option.value === recomputeSessionID)?.label || recomputeSessionID;

    const scopeDescription =
      recomputeScope === "session"
        ? `${recomputeEvent} · ${selectedSessionLabel}`
        : recomputeScope === "event"
        ? `${recomputeEvent} · all sessions`
        : `${recomputeEvent} · ${selectedSessionLabel} · ${recomputeTagKey}: ${recomputeTagValue}`;

    try {
      setRecomputeBusy(true);
      setRecomputeMessage(`Recomputing ${scopeDescription}...`);

      if (recomputeScope === "session") {
        await runDb("Recomputing stats", () =>
          recomputeSessionStats(userID, recomputeEvent, recomputeSessionID)
        );
      } else if (recomputeScope === "event") {
        await runDb("Recomputing stats", () =>
          recomputeEventStats(userID, recomputeEvent)
        );
      } else {
        await runDb("Recomputing stats", () =>
          recomputeTagStats(userID, {
            event: recomputeEvent,
            sessionID: recomputeSessionID,
            tagKey: recomputeTagKey,
            tagValue: recomputeTagValue,
          })
        );
      }

      setRecomputeMessage(`Recomputed ${scopeDescription}.`);
    } catch (err) {
      console.error("Manual recompute failed:", err);
      setRecomputeMessage(String(err?.message || "Recompute failed."));
    } finally {
      setRecomputeBusy(false);
    }
  };

  const scrollContainerRef = useRef(null);
  const sectionRefs = useRef({});
  const [activeSectionId, setActiveSectionId] = useState(SETTINGS_SECTIONS[0].id);
  const visibleSettingsSections = useMemo(
    () => SETTINGS_SECTIONS.filter((section) => !section.requiresUser || userID),
    [userID]
  );

  const registerSection = (id) => (el) => {
    if (el) sectionRefs.current[id] = el;
    else delete sectionRefs.current[id];
  };

  const getTabsOffset = () => {
    const tabs = scrollContainerRef.current?.querySelector(".settingsTabs");
    return tabs?.offsetHeight || 0;
  };

  const handleSettingsScroll = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const atBottom =
      container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
    if (atBottom) {
      const last = visibleSettingsSections[visibleSettingsSections.length - 1];
      if (last) setActiveSectionId(last.id);
      return;
    }
    const threshold = container.scrollTop + getTabsOffset() + 24;
    let current = visibleSettingsSections[0]?.id;
    for (const section of visibleSettingsSections) {
      const el = sectionRefs.current[section.id];
      if (el && el.offsetTop <= threshold) current = section.id;
    }
    if (current) setActiveSectionId(current);
  };

  const scrollToSection = (id, behavior = "instant") => {
    const container = scrollContainerRef.current;
    const el = sectionRefs.current[id];
    if (!container || !el) return;
    setActiveSectionId(id);
    container.scrollTo({ top: Math.max(0, el.offsetTop - getTabsOffset() + 1), behavior });
  };

  // Opened from somewhere that wants a particular section (e.g. "Add email").
  useEffect(() => {
    if (!initialSection) return;
    const id = setTimeout(() => scrollToSection(initialSection), 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSection]);

  return (
    <div
      className="settingsPopup"
      onClick={(e) => e.target.className === "settingsPopup" && requestClose()}
    >
      <div className="settingsPopupContent" ref={scrollContainerRef} onScroll={handleSettingsScroll}>
        <div className="settingsTabs">
        <div className="settingsHeader">
          <img src={settingsIcon} alt="" className="settingsHeader__icon" />
          <span className="settingsHeader__title">Settings</span>
          {isAdmin ? (
            <button
              type="button"
              className="settingsGuideOpen"
              onClick={() => requestLeave(true)}
              title="User counts, signups and activity (admins only)"
            >
              Admin
            </button>
          ) : null}
          <button
            type="button"
            className="settingsGuideOpen"
            onClick={() => setTutorialChapter("")}
            title="Every page, every button, and what it does"
          >
            Guide
          </button>
          <button
            type="button"
            className="settingsCloseButton"
            onClick={requestClose}
            aria-label="Close settings"
            title="Close (Esc)"
          >
            ×
          </button>
        </div>
        <nav className="settingsTabs__list" aria-label="Settings sections">
          {visibleSettingsSections.map((section) => (
            <button
              key={section.id}
              type="button"
              className={`settingsTab${activeSectionId === section.id ? " settingsTab--active" : ""}`}
              aria-current={activeSectionId === section.id ? "true" : undefined}
              onClick={() => scrollToSection(section.id)}
            >
              {section.tab}
            </button>
          ))}
        </nav>
        </div>

        <section className="settingsSection" id="settings-section-appearance" data-settings-section="appearance" ref={registerSection("appearance")}>
          <h2>Appearance</h2>
          <div className="settings-container">
            <div className="setting-item">
              <label>Primary Color:</label>
              <SettingsChoice
                onChange={(e) => updateSettings({ primaryColor: e.target.value })}
                value={settings.primaryColor}
              >
                <option value="#0E171D">Default</option>
                <option value="#0c2b40">Medium Blue</option>
                <option value="#140D21">Purple</option>
                <option value="#000000">Black</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Secondary Color:</label>
              <SettingsChoice
                onChange={(e) => updateSettings({ secondaryColor: e.target.value })}
                value={settings.secondaryColor}
              >
                <option value="#ffffff">White</option>
                <option value="#000000">Black</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Timer Size:</label>
              <SettingsChoice
                onChange={(e) => updateSettings({ timerSize: e.target.value })}
                value={settings.timerSize || "normal"}
              >
                {TIMER_SIZE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Timer Font:</label>
              <SettingsChoice
                onChange={(e) => updateSettings({ timerFont: e.target.value })}
                value={settings.timerFont || "default"}
              >
                {TIMER_FONT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Navigation Arrows:</label>
              <SettingsChoice
                value={navigationArrowStyle}
                onChange={(e) =>
                  updateSettings({
                    navigationArrowStyle: normalizeNavigationArrowStyleForUi(
                      e.target.value
                    ),
                  })
                }
              >
                {NAVIGATION_ARROW_STYLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Home Puzzle View:</label>
              <SettingsChoice
                value={settings.homePuzzleSvgView === "net" ? "net" : "3d"}
                onChange={(e) =>
                  updateSettings({
                    homePuzzleSvgView: e.target.value === "net" ? "net" : "3d",
                  })
                }
              >
                {HOME_PUZZLE_SVG_VIEW_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Phone Navigation:</label>
              <SettingsChoice
                value={settings.mobileNavStyle === "menu" ? "menu" : "bar"}
                onChange={(e) =>
                  updateSettings({
                    mobileNavStyle: e.target.value === "menu" ? "menu" : "bar",
                  })
                }
              >
                <option value="bar">Icons in top row</option>
                <option value="menu">Menu button</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Megaminx View:</label>
              <SettingsChoice
                value={settings.megaminxSvgView === "top" ? "top" : "front"}
                onChange={(e) =>
                  updateSettings({
                    megaminxSvgView: e.target.value === "top" ? "top" : "front",
                  })
                }
              >
                <option value="front">Front (F facing you)</option>
                <option value="top">Top down (U facing you)</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Best Time Matrix Puzzle Icons</label>
              <SettingsChoice
                value={settings.matrixPuzzleSvgStyle || "color"}
                onChange={(e) =>
                  updateSettings({ matrixPuzzleSvgStyle: e.target.value })
                }
              >
                <option value="color">Color</option>
                <option value="white">White</option>
                <option value="grayscale">Grayscale</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Stats Selector Puzzle Icon</label>
              <SettingsChoice
                value={settings.statsSelectorPuzzleSvgStyle || "grayscale"}
                onChange={(e) =>
                  updateSettings({ statsSelectorPuzzleSvgStyle: e.target.value })
                }
              >
                <option value="color">Color</option>
                <option value="white">White</option>
                <option value="grayscale">Grayscale</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Stats Container Color</label>
              <SettingsChoice
                value={settings.statsContainerColorMode || "profile"}
                onChange={(e) =>
                  updateSettings({ statsContainerColorMode: e.target.value })
                }
              >
                <option value="profile">Profile color</option>
                <option value="gray">Gray</option>
                <option value="custom">Custom</option>
              </SettingsChoice>
            </div>

            {settings.statsContainerColorMode === "custom" ? (
              <div className="setting-item">
                <label>Stats Container Custom Color</label>
                <input
                  type="color"
                  value={settings.statsContainerCustomColor || "#2EC4B6"}
                  onChange={(e) =>
                    updateSettings({ statsContainerCustomColor: e.target.value })
                  }
                />
              </div>
            ) : null}

            <div className="setting-item">
              <label>Stats Card Background Fill</label>
              <input
                type="checkbox"
                checked={settings.statsContainerBackground === true}
                onChange={(e) =>
                  updateSettings({ statsContainerBackground: e.target.checked })
                }
              />
            </div>

            {settings.statsContainerBackground === true ? (
              <div className="setting-item">
                <label>Stats Card Background Strength</label>
                <input
                  type="range"
                  min="2"
                  max="50"
                  step="1"
                  value={settings.statsContainerBackgroundOpacity ?? 13}
                  onChange={(e) =>
                    updateSettings({ statsContainerBackgroundOpacity: Number(e.target.value) })
                  }
                />
                <span>{settings.statsContainerBackgroundOpacity ?? 13}%</span>
              </div>
            ) : null}

            <div className="setting-item">
              <label>Stats Selector + Overview Background Fill</label>
              <input
                type="checkbox"
                checked={settings.statsTopBarBackground === true}
                onChange={(e) =>
                  updateSettings({ statsTopBarBackground: e.target.checked })
                }
              />
            </div>

            <div className="setting-item">
              <label>Stats Cards Grow On Hover</label>
              <input
                type="checkbox"
                checked={settings.statsHoverGrow === true}
                onChange={(e) => updateSettings({ statsHoverGrow: e.target.checked })}
              />
            </div>

            <div className="setting-item">
              <label>Stats Opens With</label>
              <SettingsChoice
                value={settings.statsDefaultFrameKind === "date" ? "date" : "index"}
                onChange={(e) => updateSettings({ statsDefaultFrameKind: e.target.value })}
              >
                <option value="index">Last solves</option>
                <option value="date">Last days</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>{settings.statsDefaultFrameKind === "date" ? "Days In View" : "Solves In View"}</label>
              <input
                type="number"
                min="1"
                max={settings.statsDefaultFrameKind === "date" ? 3650 : 10000}
                step="1"
                value={
                  settings.statsDefaultFrameKind === "date"
                    ? Number(settings.statsDefaultDays ?? 7)
                    : Number(settings.statsDefaultSolveCount ?? 100)
                }
                onChange={(e) => {
                  const value = Math.max(1, Number(e.target.value) || 1);
                  updateSettings(
                    settings.statsDefaultFrameKind === "date"
                      ? { statsDefaultDays: value }
                      : { statsDefaultSolveCount: value }
                  );
                }}
              />
            </div>

            <div className="setting-item">
              <label>Stats Back / View Buttons</label>
              <input
                type="checkbox"
                checked={settings.statsNavButtonsEnabled === true}
                onChange={(e) => updateSettings({ statsNavButtonsEnabled: e.target.checked })}
              />
            </div>

            <div className="setting-item">
              <label>Detail View Surface</label>
              <SettingsChoice
                value={settings.detailViewSurfaceMode || "themed"}
                onChange={(e) =>
                  updateSettings({ detailViewSurfaceMode: e.target.value })
                }
              >
                <option value="themed">Themed (player bar tint)</option>
                <option value="legacy">Legacy dark gray</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Time Color Mode</label>
              <SettingsChoice
                value={settings.timeColorMode || "binary"}
                onChange={(e) => updateSettings({ timeColorMode: e.target.value })}
              >
                <option value="binary">Binary (only best/worst)</option>
                <option value="continuous">True spectrum (by time)</option>
                <option value="bucket">Bucket spectrum (5 bands)</option>
                <option value="index">Index spectrum (evenly distributed)</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Shared Time Color Mode</label>
              <SettingsChoice
                value={settings.sharedTimeColorMode || "profile"}
                onChange={(e) => updateSettings({ sharedTimeColorMode: e.target.value })}
              >
                <option value="profile">Profile color (default)</option>
                <option value="binary">Binary (only best/worst)</option>
                <option value="continuous">True spectrum (by time)</option>
                <option value="bucket">Bucket spectrum (5 bands)</option>
                <option value="index">Index spectrum (evenly distributed)</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Shared Average Border</label>
              <SettingsChoice
                value={settings.sharedBorderStyle || "gradient"}
                onChange={(e) => updateSettings({ sharedBorderStyle: e.target.value })}
              >
                <option value="gradient">Gradient (blended, default)</option>
                <option value="hard">Hard edges (no blend)</option>
              </SettingsChoice>
            </div>

            <h3 className="settingsSectionSubheading">Cube Colours</h3>
            <CubeColorSettings
              value={settings.cubeColors}
              onChange={(cubeColors) => updateSettings({ cubeColors })}
              Choice={SettingsChoice}
            />
          </div>
        </section>

        <section className="settingsSection" id="settings-section-timer" data-settings-section="timer" ref={registerSection("timer")}>
          <h2>Timer</h2>
          <div className="settings-container">
            <h3 className="settingsSectionSubheading">Input</h3>

            <div className="setting-item">
              <label>Timer Input:</label>
              <SettingsChoice
                onChange={(e) => updateSettings({ timerInput: e.target.value })}
                value={settings.timerInput}
              >
                <option value="Keyboard">Keyboard</option>
                <option value="Type">Type</option>
                <option value={STACKMAT_INPUT}>Stackmat</option>
                <option value={GAN_TIMER_INPUT}>GAN Timer</option>
                <option value={QIYI_TIMER_INPUT}>QiYi Timer</option>
                <option value="GAN Cube">Smart Cube</option>
              </SettingsChoice>
            </div>

            {settings.timerInput === STACKMAT_INPUT ? <StackmatInputSettings Choice={SettingsChoice} /> : null}

            {isSmartCube ? (
              <div className="settingsHintText">
                GAN, MoYu and QiYi cubes connect from the same button on the timer: pick
                your cube in the browser's Bluetooth list and the right connection is
                used. If a MoYu cube is found but won't sync, allow the browser's
                Bluetooth "device advertisements" permission (Chrome) or pair the cube
                once so its address is known. On iPhone and iPad, open the site in the
                Bluefy app: Safari and Chrome there can't use Bluetooth.
              </div>
            ) : null}

            {isGanCube && (
              <>
                <div className="setting-item">
                  <label>Cube Auto Start</label>
                  <input
                    type="checkbox"
                    checked={!!settings.cubeAutoStart}
                    onChange={(e) => updateSettings({ cubeAutoStart: e.target.checked })}
                  />
                </div>

                <div className="setting-item">
                  <label>Cube Auto Stop</label>
                  <input
                    type="checkbox"
                    checked={!!settings.cubeAutoStop}
                    onChange={(e) => updateSettings({ cubeAutoStop: e.target.checked })}
                  />
                </div>

                <div className="setting-item">
                  <label>Auto Stop Idle (ms)</label>
                  <input
                    value={settings.cubeStopIdleMs ?? 1200}
                    onChange={(e) =>
                      updateSettings({ cubeStopIdleMs: Number(e.target.value) || 1200 })
                    }
                  />
                </div>

                <div className="setting-item">
                  <label>Show 3D Cube</label>
                  <input
                    type="checkbox"
                    checked={settings.cubeShow3D !== false}
                    onChange={(e) => updateSettings({ cubeShow3D: e.target.checked })}
                  />
                </div>

                <div className="setting-item">
                  <label>Show Step Bar Under Time</label>
                  <input
                    type="checkbox"
                    checked={settings.showSolveStepBar !== false}
                    onChange={(e) => updateSettings({ showSolveStepBar: e.target.checked })}
                  />
                </div>

                {settings.showSolveStepBar !== false ? (
                  <>
                    <div className="settingsHintText">
                      Step bar labels: each section switched on gets its own label
                      outside the bar, lined to its segment. Switched off, the
                      section keeps the text inside the bar, with the rest on hover.
                    </div>
                    {STEP_BAR_LABEL_SETTINGS.map(({ key, label }) => (
                      <div className="setting-item" key={key}>
                        <label>Label {label}</label>
                        <input
                          type="checkbox"
                          checked={settings[key] !== false}
                          onChange={(e) => updateSettings({ [key]: e.target.checked })}
                        />
                      </div>
                    ))}
                    <div className="setting-item">
                      <label>Show Reconstruction (Moves) In Labels</label>
                      <input
                        type="checkbox"
                        checked={settings.stepBarLabelMoves === true}
                        onChange={(e) => updateSettings({ stepBarLabelMoves: e.target.checked })}
                      />
                    </div>
                  </>
                ) : null}
              </>
            )}

            <div className="setting-item">
              <label>Disable On-Screen Keypad</label>
              <input
                type="checkbox"
                checked={!!settings.disableKeypad}
                onChange={(e) => updateSettings({ disableKeypad: e.target.checked })}
              />
            </div>

            <div className="setting-item">
              <label>Show Add Solve Button</label>
              <input
                type="checkbox"
                checked={settings.showAddSolveButton !== false}
                onChange={(e) => updateSettings({ showAddSolveButton: e.target.checked })}
              />
            </div>

            <div className="setting-item">
              <label>Hide Timer Input + Solve Source On Home</label>
              <input
                type="checkbox"
                checked={!!settings.hideAutomaticHomeTags}
                onChange={(e) =>
                  updateSettings({ hideAutomaticHomeTags: e.target.checked })
                }
              />
            </div>

            <div className="setting-item">
              <label>Relay Timing Mode</label>
              <SettingsChoice
                value={settings.relayMode || "total"}
                onChange={(e) => updateSettings({ relayMode: e.target.value })}
              >
                <option value="total">Single total time (default)</option>
                <option value="legs">Per-leg times (auto-advance)</option>
              </SettingsChoice>
            </div>

            <h3 className="settingsSectionSubheading">Scramble</h3>

            <div className="setting-item">
              <label>Scramble Type:</label>
              <SettingsChoice
                value={scrambleMode}
                onChange={(e) =>
                  updateSettings({
                    scrambleMode: normalizeScrambleModeForUi(e.target.value),
                  })
                }
              >
                {SCRAMBLE_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SettingsChoice>
            </div>

            <div className="settingsHintText settingsHintText--tight">
              Random State uses cubing.js for supported WCA events. Legacy uses your
              previous scramble generator behavior.
            </div>

            <h3 className="settingsSectionSubheading">Inspection</h3>

            <div className="setting-item">
              <label>WCA Inspection</label>
              <input
                type="checkbox"
                checked={!!settings.inspectionEnabled}
                onChange={(e) => updateSettings({ inspectionEnabled: e.target.checked })}
                disabled={isTimerDevice || isGanCube}
              />
            </div>

            <div className="setting-item">
              <label>Inspection Beeps</label>
              <input
                type="checkbox"
                checked={!!settings.inspectionBeeps}
                onChange={(e) => updateSettings({ inspectionBeeps: e.target.checked })}
                disabled={!settings.inspectionEnabled || isTimerDevice || isGanCube}
              />
            </div>

            <div className="setting-item">
              <label>Fullscreen Inspection</label>
              <input
                type="checkbox"
                checked={!!settings.inspectionFullscreen}
                onChange={(e) => updateSettings({ inspectionFullscreen: e.target.checked })}
                disabled={!settings.inspectionEnabled || isTimerDevice || isGanCube}
              />
            </div>

            <div className="setting-item">
              <label>Inspection Style</label>
              <SettingsChoice
                value={settings.inspectionCountDirection || "down"}
                onChange={(e) =>
                  updateSettings({ inspectionCountDirection: e.target.value })
                }
                disabled={!settings.inspectionEnabled || isTimerDevice || isGanCube}
              >
                <option value="down">Countdown (15 → 0)</option>
                <option value="up">Count up (0 → 15)</option>
              </SettingsChoice>
            </div>
          </div>
        </section>

        <section className="settingsSection" id="settings-section-layout" data-settings-section="layout" ref={registerSection("layout")}>
          <h2>Home Layout</h2>
          <div className="settings-container">
            <h3 className="settingsSectionSubheading">Time List</h3>

            <div className="setting-item">
              <label>Non-Rolling Time List</label>
              <input
                type="checkbox"
                checked={!settings.horizontalTimeList}
                onChange={(e) => updateSettings({ horizontalTimeList: !e.target.checked })}
              />
            </div>

            <div className="setting-item">
              <label>Enable Horizontal TimeList Scrolling</label>
              <input
                type="checkbox"
                checked={!!settings.horizontalTimeListScroll}
                onChange={(e) =>
                  updateSettings({ horizontalTimeListScroll: e.target.checked })
                }
                disabled={!settings.horizontalTimeList}
              />
            </div>

            <div className="setting-item">
              <label>Horizontal TimeList Columns</label>
              <SettingsChoice
                value={settings.horizontalTimeListCols || "auto"}
                onChange={(e) => updateSettings({ horizontalTimeListCols: e.target.value })}
                disabled={!settings.horizontalTimeList}
              >
                <option value="auto">Auto (12 desktop, 5 small)</option>
                <option value="12">Force 12</option>
                <option value="5">Force 5</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Non-Rolling Columns</label>
              <SettingsChoice
                value={settings.nonRollingTimeListCols || "auto"}
                onChange={(e) => updateSettings({ nonRollingTimeListCols: e.target.value })}
                disabled={!!settings.horizontalTimeList}
              >
                <option value="auto">Auto (12 desktop, 5 small)</option>
                <option value="12">Always 12</option>
                <option value="5">Always 5</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Non-Rolling Max Rows</label>
              <SettingsChoice
                value={String(settings.nonRollingTimeListMaxRows || 3)}
                onChange={(e) =>
                  updateSettings({ nonRollingTimeListMaxRows: Number(e.target.value) })
                }
                disabled={!!settings.horizontalTimeList}
              >
                <option value="3">3 rows</option>
                <option value="2">2 rows</option>
                <option value="1">1 row</option>
              </SettingsChoice>
            </div>

            <h3 className="settingsSectionSubheading">Beside Timer</h3>

            <div className="setting-item">
              <label>Left Of Timer</label>
              <SettingsChoice
                value={settings.homeLeftOfTimer || "none"}
                onChange={(e) => updateSettings({ homeLeftOfTimer: e.target.value })}
              >
                <option value="none">Nothing (both below)</option>
                <option value="timelist">Time List (vertical)</option>
                <option value="averages">Averages (vertical)</option>
              </SettingsChoice>
            </div>

            <div className="settingsHintText settingsHintText--tight">
              Moves the time list or averages beside the timer as a vertical column. On narrow
              screens it falls back to the normal layout below the timer.
            </div>

            <div className="setting-item">
              <label>Averages Order</label>
              <SettingsChoice
                value={settings.homeAveragesOrder || "single-last"}
                onChange={(e) => updateSettings({ homeAveragesOrder: e.target.value })}
              >
                <option value="single-last">Single last (AO100 → Single)</option>
                <option value="single-first">Single first (Single → AO100)</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Vertical Time List Order</label>
              <SettingsChoice
                value={settings.verticalTimeListOrder || "newest-first"}
                onChange={(e) => updateSettings({ verticalTimeListOrder: e.target.value })}
              >
                <option value="newest-first">Newest at top</option>
                <option value="newest-last">Newest at bottom</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Vertical Time List Scrolling</label>
              <input
                type="checkbox"
                checked={settings.verticalTimeListScroll !== false}
                onChange={(e) => updateSettings({ verticalTimeListScroll: e.target.checked })}
              />
            </div>

            <div className="settingsHintText settingsHintText--tight">
              Averages Order flips the columns below the timer and the rows in the vertical
              averages. The Vertical Time List settings apply to the time list beside the timer;
              with scrolling off it shows 12 solves at a time with arrows.
            </div>
          </div>
        </section>

        <section className="settingsSection" id="settings-section-averages" data-settings-section="averages" ref={registerSection("averages")}>
          <h2>Averages</h2>
          <div className="settings-container">
            <div className="setting-item">
              <label>Stats Summary Layout</label>
              <SettingsChoice
                value={settings.statsSummaryLayout || "row"}
                onChange={(e) => updateSettings({ statsSummaryLayout: e.target.value })}
              >
                <option value="row">Row view</option>
              </SettingsChoice>
            </div>

            <div className="setting-item">
              <label>Show Averages On Small Screens</label>
              <input
                type="checkbox"
                checked={settings.homeAveragesOnSmallScreens === true}
                onChange={(e) =>
                  updateSettings({ homeAveragesOnSmallScreens: e.target.checked })
                }
              />
            </div>

            <div className="settingsHintText settingsHintText--tight">
              Phones leave the averages table off the home page to keep it simple. Larger screens
              always show it.
            </div>

            <div className="setting-item">
              <label>Show Strict Averages</label>
              <input
                type="checkbox"
                checked={settings.showStrictAverages !== false}
                onChange={(e) => updateSettings({ showStrictAverages: e.target.checked })}
              />
            </div>

            <div className="settingsHintText settingsHintText--tight">
              Controls the Strict column on the home page averages table and the Strict values in
              overall stats summaries.
            </div>

            <div className="setting-item setting-item--stacked">
              <label>Average Trimming</label>
              <div className="settingsAverageTrim">
                <div className="settingsAverageTrim__lede">
                  Averages drop the fastest and slowest {AVERAGE_TRIM_PERCENT * 100}% of the window
                  from each end, never fewer than one solve &mdash; the convention csTimer and most
                  other timers use. At Ao5 and Ao12 that works out to a single solve per side, so
                  those stay identical to the WCA definition. Mo3 is a straight mean with nothing
                  removed.
                </div>
                <table className="settingsAverageTrim__table">
                  <thead>
                    <tr>
                      <th scope="col">Average</th>
                      <th scope="col">Removed each end</th>
                      <th scope="col">Solves counted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {AVERAGE_TRIM_ROWS.map((row) => (
                      <tr key={row.label}>
                        <th scope="row">{row.label}</th>
                        <td>{row.trim === 0 ? "none" : row.trim}</td>
                        <td>{row.counted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="settingsAverageTrim__note">
                  DNFs count as the slowest solves, so the trim absorbs them. An average is only a
                  DNF once it holds more DNFs than there are removed slots &mdash; one for Ao5 and
                  Ao12, five for an Ao100.
                </div>
              </div>
            </div>

            <div className="setting-item">
              <label>Tolerate DNFs In Means</label>
              <input
                type="checkbox"
                checked={settings.tolerateDnfInMeans !== false}
                onChange={(e) => updateSettings({ tolerateDnfInMeans: e.target.checked })}
              />
            </div>

            <div className="setting-item setting-item--stacked">
              <label />
              <div className="settingsAverageTrim">
                <div className="settingsAverageTrim__lede">
                  A mean removes nothing, so a DNF has nowhere to go. With this on, a best mean
                  may contain up to {MEAN_DNF_TOLERANCE_PERCENT * 100}% DNFs, which are left out
                  of the mean &mdash; so a Mo100 holding 5 DNFs is really a mean of 95. With it
                  off, a mean of N requires N successes. Mo3 is always strict either way, matching
                  the WCA definition.
                </div>
                <table className="settingsAverageTrim__table">
                  <thead>
                    <tr>
                      <th scope="col">Mean</th>
                      <th scope="col">DNFs allowed</th>
                      <th scope="col">Solves averaged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MEAN_DNF_ROWS.map((row) => (
                      <tr key={row.label}>
                        <th scope="row">{row.label}</th>
                        <td>{settings.tolerateDnfInMeans === false ? "none" : row.tolerated}</td>
                        <td>
                          {settings.tolerateDnfInMeans === false
                            ? row.size
                            : `${row.size - row.tolerated}\u2013${row.size}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="settingsAverageTrim__note">
                  Both variants are stored for every window, so this switches instantly and needs
                  no stats recompute.
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="settingsSection" id="settings-section-overlays" data-settings-section="overlays" ref={registerSection("overlays")}>
          <h2>Home Stat Overlays</h2>
          <div className="settings-container">
            <div className="settingsHintText settingsHintText--tight">
              These charts float on top of the home page without changing the timer or averages
              layout underneath.
            </div>

            <div className="setting-item">
              <label>Home Graph Recent Solves (0 = all)</label>
              <input
                type="number"
                min="0"
                max="10000"
                step="1"
                value={Number.isFinite(homeStatsSolveLimit) ? homeStatsSolveLimit : 50}
                onChange={(e) =>
                  updateSettings({
                    homeStatsSolveLimit: Math.max(0, Number(e.target.value) || 0),
                  })
                }
              />
            </div>

            {HOME_STAT_SLOT_ORDER.map((slotKey) => {
              const slot = homeStatSlots[slotKey];
              const meta = HOME_STAT_SLOT_META[slotKey];
              const metricOptions = getHomeStatMetricOptions(slot.chartType);

              return (
                <div className="settingsSubsection" key={slotKey}>
                  <div className="settingsSubsectionTitle">{meta.label}</div>

                  <div className="setting-item">
                    <label>Enabled</label>
                    <input
                      type="checkbox"
                      checked={!!slot.enabled}
                      onChange={(e) => updateHomeStatSlot(slotKey, { enabled: e.target.checked })}
                    />
                  </div>

                  <div className="setting-item">
                    <label>Chart Type</label>
                    <SettingsChoice
                      value={slot.chartType}
                      onChange={(e) =>
                        updateHomeStatSlot(slotKey, {
                          chartType: e.target.value,
                          ...(e.target.value === "summary" ? { summaryColorCustomized: false } : {}),
                        })
                      }
                    >
                      {HOME_STAT_CHART_TYPE_OPTIONS.map((option) => (
                        <option key={`${slotKey}-${option.value}`} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SettingsChoice>
                  </div>

                  <div className="setting-item">
                    <label>Color Scheme</label>
                    <SettingsChoice
                      value={slot.colorScheme || "default"}
                      onChange={(e) =>
                        updateHomeStatSlot(slotKey, {
                          colorScheme: e.target.value,
                          ...(slot.chartType === "summary" ? { summaryColorCustomized: true } : {}),
                        })
                      }
                    >
                      {HOME_STAT_COLOR_SCHEME_OPTIONS.map((option) => (
                        <option key={`${slotKey}-color-${option.value}`} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SettingsChoice>
                  </div>

                  {metricOptions.length > 0 && (
                    <div className="setting-item">
                      <label>{slot.chartType === "pie" ? "Breakdown" : "Metric"}</label>
                      <SettingsChoice
                        value={slot.chartType === "pie" ? slot.pieBreakdown : slot.lineMetric}
                        onChange={(e) =>
                          updateHomeStatSlot(
                            slotKey,
                            slot.chartType === "pie"
                              ? { pieBreakdown: e.target.value }
                              : { lineMetric: e.target.value }
                          )
                        }
                      >
                        {metricOptions.map((option) => (
                          <option key={`${slotKey}-metric-${option.value}`} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </SettingsChoice>
                    </div>
                  )}

                  {slot.chartType === "line" && (
                    <div className="setting-item">
                      <label>Group By</label>
                      <SettingsChoice
                        value={slot.lineGroupBy}
                        onChange={(e) => updateHomeStatSlot(slotKey, { lineGroupBy: e.target.value })}
                      >
                        {HOME_STAT_LINE_GROUP_OPTIONS.map((option) => (
                          <option key={`${slotKey}-group-${option.value}`} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </SettingsChoice>
                    </div>
                  )}

                  {slot.chartType === "percent" && (
                    <div className="setting-item">
                      <label>Threshold (s)</label>
                      <input
                        type="number"
                        min="1"
                        max="300"
                        step="0.1"
                        value={slot.percentThresholdSeconds}
                        onChange={(e) =>
                          updateHomeStatSlot(slotKey, {
                            percentThresholdSeconds: Number(e.target.value) || 10,
                          })
                        }
                      />
                    </div>
                  )}

                  {slot.chartType === "summary" && (
                    <>
                      <div className="setting-item">
                        <label>Summary Layout</label>
                        <SettingsChoice
                          value={slot.summaryLayout || "tile"}
                          onChange={(e) =>
                            updateHomeStatSlot(slotKey, { summaryLayout: e.target.value })
                          }
                        >
                          {HOME_STAT_SUMMARY_LAYOUT_OPTIONS.map((option) => (
                            <option key={`${slotKey}-summary-layout-${option.value}`} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </SettingsChoice>
                      </div>

                      <div className="setting-item">
                        <label>Show Summary Meta</label>
                        <input
                          type="checkbox"
                          checked={!!slot.summaryShowMeta}
                          onChange={(e) =>
                            updateHomeStatSlot(slotKey, { summaryShowMeta: e.target.checked })
                          }
                        />
                      </div>

                      <div className="setting-item">
                        <label>Surface Style</label>
                        <SettingsChoice
                          value={slot.summarySurface || "flat"}
                          onChange={(e) =>
                            updateHomeStatSlot(slotKey, { summarySurface: e.target.value })
                          }
                        >
                          {HOME_STAT_SUMMARY_SURFACE_OPTIONS.map((option) => (
                            <option key={`${slotKey}-summary-surface-${option.value}`} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </SettingsChoice>
                      </div>
                    </>
                  )}

                  <div className="setting-item">
                    <label>Width (px)</label>
                    <input
                      type="number"
                      min="120"
                      max="1200"
                      step="10"
                      value={slot.width}
                      onChange={(e) =>
                        updateHomeStatSlot(slotKey, { width: Number(e.target.value) || slot.width })
                      }
                    />
                  </div>

                  <div className="setting-item">
                    <label>Height (px)</label>
                    <input
                      type="number"
                      min="90"
                      max="700"
                      step="10"
                      value={slot.height}
                      onChange={(e) =>
                        updateHomeStatSlot(slotKey, { height: Number(e.target.value) || slot.height })
                      }
                    />
                  </div>

                  <div className="setting-item">
                    <label>Opacity</label>
                    <input
                      type="number"
                      min="0.05"
                      max="1"
                      step="0.05"
                      value={slot.opacity}
                      onChange={(e) =>
                        updateHomeStatSlot(slotKey, {
                          opacity: Math.max(0.05, Math.min(1, Number(e.target.value) || slot.opacity)),
                        })
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="settingsSection" id="settings-section-keys" data-settings-section="keys" ref={registerSection("keys")}>
          <h2>Key Bindings</h2>
          <div className="settings-container">
            <div className="setting-item">
              <label>Primary Modifier</label>
              <div>{primaryModifierLabel} on this device</div>
            </div>
            <div className="setting-item">
              <label>Shortcut Rule</label>
              <div>
                Navigation uses <strong>{primaryModifierLabel}</strong>. Solve edits use
                <strong> Ctrl+Shift</strong>. Scramble navigation defaults to
                <strong> Option+Left/Right</strong>.
              </div>
            </div>
            <div className="setting-item">
              <label>Quick Tags (last solve)</label>
              <div>
                Hold <strong>,</strong> then press: a PLL letter (<strong>T</strong>,
                <strong> J</strong>+<strong>A</strong>, …), an OLL number
                (<strong>0</strong> = skip), <strong>O</strong> for OLL parity,
                <strong> P</strong> for PLL parity, or <strong>X</strong> for edge parity.
                Works on 3x3 through 7x7; parity keys toggle and only apply to big cubes
                (edge parity on 5x5–7x7).
              </div>
            </div>

            {Object.entries(settings.eventKeyBindings || {}).map(([event, combo]) => (
              <div className="setting-item" key={`event-${event}`}>
                <label>{EVENT_KEYBINDING_LABELS[event] || event}</label>
                <input
                  value={combo}
                  placeholder={formatShortcutForDisplay(combo)}
                  onChange={(e) =>
                    updateSettings({
                      eventKeyBindings: {
                        ...(settings.eventKeyBindings || {}),
                        [event]: e.target.value,
                      },
                    })
                  }
                />
              </div>
            ))}

            {Object.entries(settings.pageKeyBindings || {}).map(([page, combo]) => (
              <div className="setting-item" key={`page-${page}`}>
                <label>{PAGE_KEYBINDING_LABELS[page] || page}</label>
                <input
                  value={combo}
                  placeholder={formatShortcutForDisplay(combo)}
                  onChange={(e) =>
                    updateSettings({
                      pageKeyBindings: {
                        ...(settings.pageKeyBindings || {}),
                        [page]: e.target.value,
                      },
                    })
                  }
                />
              </div>
            ))}

            {Object.entries(settings.uiKeyBindings || {}).map(([action, combo]) => (
              <div className="setting-item" key={`ui-${action}`}>
                <label>{UI_KEYBINDING_LABELS[action] || action}</label>
                <input
                  value={combo}
                  placeholder={formatShortcutForDisplay(combo)}
                  onChange={(e) =>
                    updateSettings({
                      uiKeyBindings: {
                        ...(settings.uiKeyBindings || {}),
                        [action]: e.target.value,
                      },
                    })
                  }
                />
              </div>
            ))}

            {Object.entries(settings.solveKeyBindings || {}).map(([action, combo]) => (
              <div className="setting-item" key={`solve-${action}`}>
                <label>{SOLVE_KEYBINDING_LABELS[action] || action}</label>
                <input
                  value={combo}
                  placeholder={formatShortcutForDisplay(combo)}
                  onChange={(e) =>
                    updateSettings({
                      solveKeyBindings: {
                        ...(settings.solveKeyBindings || {}),
                        [action]: e.target.value,
                      },
                    })
                  }
                />
              </div>
            ))}
          </div>
        </section>

        {userID ? (
          <section className="settingsSection" id="settings-section-account" data-settings-section="account" ref={registerSection("account")}>
            <h2>Account</h2>
            <div className="settings-container">
              <AccountEmailSettings accountEmail={accountEmail} onChanged={onAccountEmailChanged} />
            </div>
          </section>
        ) : null}

        <section className="settingsSection" id="settings-section-profile" data-settings-section="profile" ref={registerSection("profile")}>
          <h2>Profile Settings</h2>
          <div className="settings-container">
            <div className="setting-item">
              <label>Username:</label>
              <input
                value={profileData.Name}
                onChange={(e) => handleProfileChange("Name", e.target.value)}
              />
            </div>

            <div className="setting-item">
              <label>Color:</label>
              <ProfileColorPicker
                value={profileData.Color}
                onChange={(color) => handleProfileChange("Color", color)}
              />
            </div>

            <div className="setting-item">
              <label>Profile Event:</label>
              <select
                value={String(profileData.ProfileEvent || "333").toUpperCase()}
                onChange={(e) => handleProfileChange("ProfileEvent", e.target.value)}
              >
                {!PROFILE_EVENT_OPTIONS.some(
                  (option) => option.value === String(profileData.ProfileEvent || "333").toUpperCase()
                ) ? (
                  <option value={String(profileData.ProfileEvent).toUpperCase()}>
                    {profileData.ProfileEvent}
                  </option>
                ) : null}
                {PROFILE_EVENT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="setting-item">
              <label>Profile Scramble:</label>
              <input
                value={profileData.ProfileScramble}
                onChange={(e) => handleProfileChange("ProfileScramble", e.target.value)}
              />
            </div>

            <div className="setting-item">
              <label>Chosen Stats:</label>
              <input
                value={profileData.ChosenStats.join(", ")}
                onChange={(e) => handleCommaListChange("ChosenStats", e.target.value)}
              />
            </div>

            <div className="setting-item">
              <label>Date Founded:</label>
              <div className="settingsStaticValue" title="Set when your account was created">
                {formatDateFounded(profileData.DateFounded)}
              </div>
            </div>

            <div className="setting-item">
              <label>Cube Collection:</label>
              <input
                value={profileData.CubeCollection.join(", ")}
                onChange={(e) => handleCommaListChange("CubeCollection", e.target.value)}
              />
            </div>

            <div className="setting-item">
              <label>WCA ID:</label>
              <input
                value={profileData.WCAID}
                onChange={(e) => handleProfileChange("WCAID", e.target.value)}
              />
            </div>

          </div>
        </section>

        {userID && (
          <section className="settingsSection" id="settings-section-privacy" data-settings-section="privacy" ref={registerSection("privacy")}>
            <h2>Privacy</h2>
            <div className="settings-container">
              <div className="settingsHintText">
                Choose who can find you, contact you and see each part of your profile. Friends are people you follow who
                follow you back.
              </div>

              <div className="setting-item settingsActionsRow">
                <label>Quick set:</label>
                <div className="settingsActionGroup">
                  <button
                    type="button"
                    className="settingsActionButton settingsActionButtonSecondary"
                    onClick={() => setAllPrivacy("public")}
                  >
                    Show everything
                  </button>
                  <button
                    type="button"
                    className="settingsActionButton settingsActionButtonSecondary"
                    onClick={() => setAllPrivacy("private")}
                  >
                    Hide everything
                  </button>
                  <button
                    type="button"
                    className="settingsActionButton settingsActionButtonSecondary"
                    onClick={() =>
                      setProfileData((prev) => ({ ...prev, Privacy: normalizePrivacyForUi(null) }))
                    }
                  >
                    Defaults
                  </button>
                </div>
              </div>

              {PRIVACY_ROWS.map((row) => (
                <React.Fragment key={row.key}>
                  <div className="setting-item">
                    <label>{row.label}:</label>
                    <SettingsChoice
                      value={profileData.Privacy?.[row.key] || row.defaultAudience}
                      onChange={(e) => handlePrivacyChange(row.key, e.target.value)}
                    >
                      <option value="public">Everyone</option>
                      <option value="followers">Followers</option>
                      <option value="friends">Friends</option>
                      <option value="private">{row.privateLabel || "Only me"}</option>
                    </SettingsChoice>
                  </div>
                  <div className="settingsHintText settingsHintText--tight">
                    {row.hint}
                    {row.key === "fullStats"
                      ? ` You share with ${statsShareCount} ${statsShareCount === 1 ? "person" : "people"}; manage the list with Share in your profile's Following tab.`
                      : ""}
                  </div>
                </React.Fragment>
              ))}

              <div className="setting-item">
                <label>Private account</label>
                <input
                  type="checkbox"
                  checked={profileData.PrivateAccount === true}
                  onChange={(e) => handleProfileChange("PrivateAccount", e.target.checked)}
                />
              </div>
              <div className="settingsHintText settingsHintText--tight">
                New followers need your approval, and people who don't follow you only see your
                name and picture, whatever is set above. You still show in search unless you turn that
                off. Turning this off approves everyone waiting.
              </div>
            </div>
          </section>
        )}

        <section className="settingsSection" id="settings-section-wca" data-settings-section="wca" ref={registerSection("wca")}>
          <h2>WCA Import</h2>
          <div className="settings-container">
            <div className="setting-item">
              <label>Sync:</label>
              <button
                type="button"
                className="settingsActionButton"
                onClick={handleWcaSync}
                disabled={!userID || isSaving || isSyncingWca || !String(profileData.WCAID || "").trim()}
              >
                {isSyncingWca ? "Importing..." : wcaButtonLabel}
              </button>
            </div>

            <div className="setting-item">
              <label>Last Sync:</label>
              <div className="settingsStaticValue">{wcaLastSyncText}</div>
            </div>

            <div className="setting-item">
              <label>Solve Source:</label>
              <input
                type="text"
                value={defaultWcaSolveSource}
                onChange={(e) => updateSettings({ wcaImportSolveSource: e.target.value })}
                placeholder="WCA"
              />
            </div>

            {WCA_IMPORT_EVENT_OPTIONS.map(({ code, label }) => (
              <div className="setting-item" key={code}>
                <label>{label} Session:</label>
                <select
                  value={settings?.wcaImportSessionByEvent?.[code] || "main"}
                  onChange={(e) => handleWcaSessionChange(code, e.target.value)}
                >
                  {(sessionOptionsByEvent?.[code] || [{ id: "main", label: "Main" }]).map(
                    (option) => (
                      <option key={`${code}-${option.id}`} value={option.id}>
                        {option.label}
                      </option>
                    )
                  )}
                </select>
              </div>
            ))}

            <div className="settingsHintText">
              WCA imports use the selected session for each event and tag imported solves with
              the fixed `Solve Source` tag so you can filter them later.
            </div>

            {wcaSyncSummary ? <div className="settingsHintText">{wcaSyncSummary}</div> : null}
          </div>
        </section>

        <section className="settingsSection" id="settings-section-tags" data-settings-section="tags" ref={registerSection("tags")}>
          <h2>Tags & Cubes</h2>
          <div className="settings-container">
            <h3 className="settingsSectionSubheading">Cube Collection</h3>

            <div className="settingsHintText settingsHintText--sectionStart">
              Add cube models by puzzle type. Families like `3x3`, `3x3 OH`, and `3x3 BLD` share the same model list.
            </div>

            <div className="settingsCubeCollectionGrid">
              {CUBE_MODEL_GROUPS.map((group) => (
                <CubeCollectionCardEditor
                  key={group.key}
                  title={group.label}
                  meta={
                    group.aliases.length > 0 ? `Used by: ${group.aliases.join(", ")}` : "Shared list"
                  }
                  options={getCubeModelGroupOptions(tagConfig, group.key)}
                  tagColors={getTagColorMapForEvent(tagColorCatalog, group.key)?.CubeModel || {}}
                  onAddOption={(value) => addCubeModelToGroup(group.key, value)}
                  onRemoveOption={(value) => removeCubeModelFromGroup(group.key, value)}
                />
              ))}
            </div>

            <h3 className="settingsSectionSubheading">Tag Configuration</h3>

            <div className="setting-item">
              <label>{tagConfig?.Fixed?.CrossColor?.label || "Start Color"} Options:</label>
              <input
                value={(tagConfig?.Fixed?.CrossColor?.options || []).join(", ")}
                onChange={(e) => handleFixedOptionsChange("CrossColor", e.target.value)}
                placeholder="White, Yellow, Red, Orange, Blue, Green"
              />
            </div>

            {customSlots.map((slot, index) => (
              <React.Fragment key={slot.slot}>
                <div className="setting-item">
                  <label>{slot.slot} Label:</label>
                  <input
                    value={slot.label || ""}
                    onChange={(e) =>
                      handleCustomSlotChange(index, { label: e.target.value })
                    }
                    placeholder={`Custom tag ${index + 1}`}
                  />
                </div>

                <div className="setting-item">
                  <label>{slot.slot} Options:</label>
                  <input
                    value={(slot.options || []).join(", ")}
                    onChange={(e) =>
                      handleCustomSlotChange(index, {
                        options: cleanArrayInput(e.target.value),
                      })
                    }
                    placeholder="Home, Away, Comp"
                  />
                </div>
              </React.Fragment>
            ))}
          </div>
        </section>

        {userID && (
          <section className="settingsSection" id="settings-section-stats" data-settings-section="stats" ref={registerSection("stats")}>
            <h2>Stats Recompute</h2>
            <div className="settings-container">
              <div className="setting-item">
                <label>Scope:</label>
                <SettingsChoice
                  value={recomputeScope}
                  onChange={(e) => setRecomputeScope(e.target.value)}
                >
                  {RECOMPUTE_SCOPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </SettingsChoice>
              </div>

              <div className="setting-item">
                <label>Event:</label>
                <select
                  value={recomputeEvent}
                  onChange={(e) => setRecomputeEvent(e.target.value)}
                >
                  {recomputeEventOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="setting-item">
                <label>{recomputeScope === "event" ? "Scope View:" : "Session:"}</label>
                <select
                  value={recomputeSessionID}
                  onChange={(e) => setRecomputeSessionID(e.target.value)}
                  disabled={recomputeScope === "event"}
                >
                  {recomputeSessionOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              {recomputeScope === "tag" && (
                <>
                  <div className="setting-item">
                    <label>Tag Key:</label>
                    <SettingsChoice
                      value={recomputeTagKey}
                      onChange={(e) => setRecomputeTagKey(e.target.value)}
                    >
                      {TAG_KEY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SettingsChoice>
                  </div>

                  {recomputeTagValueOptions.length > 0 ? (
                    <div className="setting-item">
                      <label>Tag Value:</label>
                      <select
                        value={recomputeTagValue}
                        onChange={(e) => setRecomputeTagValue(e.target.value)}
                      >
                        {recomputeTagValueOptions.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="setting-item">
                      <label>Tag Value:</label>
                      <input
                        type="text"
                        value={recomputeTagValue}
                        onChange={(e) => setRecomputeTagValue(e.target.value)}
                        placeholder="WCA"
                      />
                    </div>
                  )}
                </>
              )}

              <div className="setting-item settingsActionsRow">
                <label>Run:</label>
                <div className="settingsActionGroup">
                  <button
                    type="button"
                    className="settingsActionButton"
                    onClick={handleManualRecompute}
                    disabled={
                      !recomputeEvent ||
                      recomputeBusy ||
                      (recomputeScope === "tag" && !String(recomputeTagValue || "").trim())
                    }
                  >
                    {recomputeBusy ? "Recomputing..." : "Recompute Selected Scope"}
                  </button>

                  {canShowStatsSection ? (
                    <button
                      type="button"
                      className="settingsActionButton settingsActionButtonSecondary"
                      onClick={onStatsRecompute}
                      disabled={!statsContext?.canRecomputeOverall || statsContext?.loadingOverallStats}
                    >
                      {statsContext?.loadingOverallStats ? "Recomputing..." : "Use Current Stats Scope"}
                    </button>
                  ) : null}

                  {onStatsImport ? (
                    <button
                      type="button"
                      className="settingsActionButton settingsActionButtonSecondary"
                      onClick={onStatsImport}
                      disabled={!!statsContext?.importBusy}
                    >
                      {statsContext?.importBusy ? "Importing..." : "Open Import"}
                    </button>
                  ) : null}

                  {onStatsExport ? (
                    <button
                      type="button"
                      className="settingsActionButton settingsActionButtonSecondary"
                      onClick={onStatsExport}
                      disabled={!statsContext?.canExport || !!statsContext?.exportBusy}
                    >
                      {statsContext?.exportBusy ? "Exporting..." : "Open Export"}
                    </button>
                  ) : null}

                  {recomputeMessage ? (
                    <div className="settingsHelpText">{recomputeMessage}</div>
                  ) : statsContext?.recomputeStatusText ? (
                    <div className="settingsHelpText">{statsContext.recomputeStatusText}</div>
                  ) : null}
                </div>
              </div>
            </div>
          </section>
        )}

        <div className="settingsFooter">
          <div className="settingsFooter__save">
            <button className="save-button" onClick={saveAllChanges} disabled={isSaving}>
              {isSaving ? "Saving..." : "Save All"}
            </button>
            {hasUnsavedChanges && (
              <span className="settingsFooter__unsaved">Unsaved profile or tag changes</span>
            )}
          </div>
          {userID && (
            <button className="signOutButton" onClick={onSignOut}>
              Sign Out
            </button>
          )}
        </div>
        <p className="settingsLegalLinks">
          <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a>
          <span aria-hidden="true"> · </span>
          <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
          <span aria-hidden="true"> · </span>
          <a href="mailto:ptstimer@gmail.com">Contact / delete account</a>
        </p>
      </div>

      {showUnsavedPrompt && (
        <div className="settingsUnsavedPrompt" role="alertdialog" aria-modal="true" aria-labelledby="settings-unsaved-title">
          <div className="settingsUnsavedPrompt__card">
            <h3 id="settings-unsaved-title">Save your changes?</h3>
            <p>
              You changed profile or tag settings that haven&rsquo;t been saved. Other settings
              are already saved automatically.
            </p>
            <div className="settingsUnsavedPrompt__actions">
              <button
                type="button"
                className="settingsActionButton settingsActionButtonSecondary"
                onClick={() => setShowUnsavedPrompt(false)}
                disabled={isSaving}
              >
                Keep Editing
              </button>
              <button
                type="button"
                className="settingsActionButton settingsActionButtonSecondary"
                onClick={finishClose}
                disabled={isSaving}
              >
                Discard
              </button>
              <button
                type="button"
                className="settingsActionButton"
                onClick={saveAndClose}
                disabled={isSaving || !userID}
              >
                {isSaving ? "Saving..." : "Save & Close"}
              </button>
            </div>
          </div>
        </div>
      )}

      {tutorialChapter !== null && (
        <TutorialGuide initialChapter={tutorialChapter} onClose={() => setTutorialChapter(null)} />
      )}

      {statusMessage && <div className="status-message">{statusMessage}</div>}
    </div>
  );
}

export default Settings;
