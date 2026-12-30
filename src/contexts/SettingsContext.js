import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
} from "react";
import { DEFAULT_CUBE_COLORS, normalizeCubeColors, setCubeColors } from "../utils/cubeColors";
import {
  getDefaultHomeStatsSlots,
  normalizeHomeStatsSlots,
  normalizeHomeStatsSolveLimit,
} from "../components/HomeStats/homeStatsConfig";
import { darkenHex, hexToRgbString } from "../utils/colorUtils";
import {
  defaultEventBindings,
  defaultPageBindings,
  defaultSolveBindings,
  defaultUiBindings,
} from "../utils/keybindings";
import { SHARED_TAG_FIELDS } from "../components/TagBar/tagUtils";

const SettingsContext = createContext(null);

export const useSettings = () => useContext(SettingsContext);

function clampStatsDefault(value, min, max, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function normalizeScrambleMode(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();

  if (raw === "legacy") return "legacy";
  return "random-state";
}

function normalizeNavigationArrowStyle(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();

  if (raw === "classic") return "classic";
  return "scramble";
}

function normalizeTimerSize(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();

  if (raw === "small") return "small";
  if (raw === "large") return "large";
  return "normal";
}

function normalizeTimerFont(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();

  if (raw === "digital") return "digital";
  return "default";
}

function normalizeHomePuzzleSvgView(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return raw === "net" ? "net" : "3d";
}

function normalizeMegaminxSvgView(rawValue) {
  return String(rawValue || "").trim().toLowerCase() === "top" ? "top" : "front";
}

// Phone navigation: "bar" (icon row across the top) or "menu" (hamburger + drawer).
function normalizeMobileNavStyle(rawValue) {
  return String(rawValue || "").trim().toLowerCase() === "menu" ? "menu" : "bar";
}

function normalizeTimeListColumns(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  if (raw === "5" || raw === "12") return raw;
  return "auto";
}

function normalizeNonRollingMaxRows(rawValue) {
  const value = Number(rawValue);
  if (value === 1 || value === 2 || value === 3) return value;
  return 3;
}

function normalizeStatsSummaryLayout() {
  return "row";
}

function normalizeDetailViewSurfaceMode(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return raw === "legacy" ? "legacy" : "themed";
}

export const STATS_CONTAINER_COLOR_MODES = ["profile", "gray", "custom"];

function normalizeStatsContainerColorMode(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return STATS_CONTAINER_COLOR_MODES.includes(raw) ? raw : "profile";
}

function normalizeStatsContainerCustomColor(rawValue) {
  const raw = String(rawValue || "").trim();
  return /^#[0-9a-f]{6}$/i.test(raw) ? raw : "#2EC4B6";
}

function normalizePlayerBarTagFields(rawValue) {
  const incoming = Array.isArray(rawValue) ? rawValue : [];
  const allowed = new Set(SHARED_TAG_FIELDS);
  const normalized = Array.from(
    new Set(
      incoming
        .map((field) => String(field || "").trim())
        .filter((field) => allowed.has(field))
    )
  );
  return normalized.length ? normalized : ["CubeModel"];
}

function normalizeTagSelectionRecord(selection) {
  const next = Object.fromEntries(SHARED_TAG_FIELDS.map((field) => [field, ""]));
  SHARED_TAG_FIELDS.forEach((field) => {
    next[field] = String(selection?.[field] || "").trim();
  });
  return next;
}

function normalizeTagDefaultsByEvent(rawValue) {
  const input = rawValue && typeof rawValue === "object" ? rawValue : {};
  return Object.fromEntries(
    Object.entries(input)
      .map(([eventKey, selection]) => [
        String(eventKey || "").trim().toUpperCase(),
        normalizeTagSelectionRecord(selection),
      ])
      .filter(([eventKey]) => !!eventKey)
  );
}

function normalizeTagDefaultsBySession(rawValue) {
  const input = rawValue && typeof rawValue === "object" ? rawValue : {};
  return Object.fromEntries(
    Object.entries(input)
      .map(([eventKey, sessionMap]) => {
        const normalizedEventKey = String(eventKey || "").trim().toUpperCase();
        const safeSessionMap = sessionMap && typeof sessionMap === "object" ? sessionMap : {};
        return [
          normalizedEventKey,
          Object.fromEntries(
            Object.entries(safeSessionMap)
              .map(([sessionID, selection]) => [
                String(sessionID || "").trim() || "main",
                normalizeTagSelectionRecord(selection),
              ])
              .filter(([sessionID]) => !!sessionID)
          ),
        ];
      })
      .filter(([eventKey]) => !!eventKey)
  );
}

function normalizeHomeTagVisibilityBySession(rawValue) {
  const input = rawValue && typeof rawValue === "object" ? rawValue : {};
  return Object.fromEntries(
    Object.entries(input)
      .map(([eventKey, sessionMap]) => {
        const normalizedEventKey = String(eventKey || "").trim().toUpperCase();
        const safeSessionMap = sessionMap && typeof sessionMap === "object" ? sessionMap : {};
        return [
          normalizedEventKey,
          Object.fromEntries(
            Object.entries(safeSessionMap)
              .map(([sessionID, fieldMap]) => {
                const safeFieldMap = fieldMap && typeof fieldMap === "object" ? fieldMap : {};
                return [
                  String(sessionID || "").trim() || "main",
                  Object.fromEntries(
                    Object.entries(safeFieldMap)
                      .map(([field, value]) => [String(field || "").trim(), value === true])
                      .filter(([field]) => SHARED_TAG_FIELDS.includes(field))
                  ),
                ];
              })
              .filter(([sessionID]) => !!sessionID)
          ),
        ];
      })
      .filter(([eventKey]) => !!eventKey)
  );
}

export const defaultSettings = {
  primaryColor: "#0E171D",
  secondaryColor: "#ffffff",
  timerInput: "Keyboard",
  timerSize: "normal",
  timerFont: "default",

  horizontalTimeList: true,
  horizontalTimeListScroll: false,
  horizontalTimeListCols: "auto",
  nonRollingTimeListCols: "auto",
  nonRollingTimeListMaxRows: 3,

  disableKeypad: false,
  timeColorMode: "index",
  sharedTimeColorMode: "profile",
  sharedBorderStyle: "gradient",
  showStrictAverages: false,
  tolerateDnfInMeans: true,
  homeLeftOfTimer: "none",
  homeAveragesOrder: "single-last",
  // Phones: the averages table under the timer is off until it is turned on.
  homeAveragesOnSmallScreens: false,
  verticalTimeListOrder: "newest-first",
  // Time list beside the timer: scroll through it (true) or page 12 at a time with arrows.
  verticalTimeListScroll: true,
  matrixPuzzleSvgStyle: "color",
  statsSelectorPuzzleSvgStyle: "grayscale",

  eventKeyBindings: defaultEventBindings,
  pageKeyBindings: defaultPageBindings,
  uiKeyBindings: defaultUiBindings,
  solveKeyBindings: defaultSolveBindings,

  inspectionEnabled: false,
  inspectionCountDirection: "up",
  inspectionBeeps: true,
  inspectionFullscreen: true,

  relayMode: "total",

  cubeAutoStart: true,
  cubeAutoStop: true,
  cubeStopIdleMs: 5000,
  cubeShow3D: true,
  showSolveStepBar: true,
  // Step bar labels outside the bar, per section (off: in-bar text + hover).
  stepBarLabelCross: true,
  stepBarLabelF2L: true,
  stepBarLabelOLL: true,
  stepBarLabelPLL: true,
  stepBarLabelMoves: false,
  // Sticker + plastic colours for every cube the app draws (src/utils/cubeColors.js).
  cubeColors: DEFAULT_CUBE_COLORS,

  showPlayerBar: true,
  lastEvent: "333",
  lastSessionByEvent: {},
  homeStatsSolveLimit: 50,
  homeStatsSlots: getDefaultHomeStatsSlots(),

  wcaImportSessionByEvent: {},
  wcaImportSolveSource: "WCA",
  wcaImportLastSyncAt: "",

  smartCubeProvider: "auto",
  // Which Cube Model tag each smart cube is, keyed by its MAC / name / id
  // (src/smart/smartCubeModelMemory.js).
  smartCubeModels: {},
  navigationArrowStyle: "scramble",
  homePuzzleSvgView: "3d",
  // Megaminx preview: "front" (F faces you, U on top) or "top" (U faces you).
  megaminxSvgView: "front",
  // Phones: "bar" (nav icons across the top) or "menu" (hamburger drawer).
  mobileNavStyle: "bar",
  showAddSolveButton: true,
  hideAutomaticHomeTags: false,
  playerBarTagFields: ["CubeModel"],
  tagDefaultsByEvent: {},
  tagDefaultsBySession: {},
  homeTagVisibilityBySession: {},
  statsSummaryLayout: "row",
  detailViewSurfaceMode: "themed",
  statsContainerColorMode: "profile",
  statsContainerCustomColor: "#2EC4B6",
  statsContainerBackground: false,
  statsContainerBackgroundOpacity: 13,
  statsTopBarBackground: false,
  statsHoverGrow: false,
  statsNavButtonsEnabled: false,
  // Tag breakdown pie: label every slice (true) or only the 5 best, 5 worst
  // and any others with room (false; the rest show on hover).
  tagBreakdownShowAllLabels: false,
  // Where the tag breakdown ring starts: "left" (9 o'clock) or "top" (12 o'clock).
  tagBreakdownStart: "left",
  // What the stats page opens on: the last N solves, or the last N days.
  statsDefaultFrameKind: "index",
  statsDefaultSolveCount: 100,
  statsDefaultDays: 7,

  // random-state = cubing.js default
  // legacy = old generateScramble behavior
  scrambleMode: "random-state",
};

// One connect button for every brand: the cube picked decides the driver
// (src/smart/autoCubeClient.js). Older saved choices (gan, moyu-wcu) fold in.
function normalizeSmartCubeProvider() {
  return "auto";
}

// "Stackmat" was only ever a second name for typing times in. The real timer is
// "Stackmat Timer" (src/smart/timerDevices.js).
function normalizeTimerInput(rawValue) {
  const raw = String(rawValue || "").trim();
  if (raw === "Stackmat") return "Type";
  return raw || defaultSettings.timerInput;
}

const HOME_LEFT_OF_TIMER_OPTIONS = ["none", "timelist", "averages"];

function normalizeHomeLeftOfTimer(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return HOME_LEFT_OF_TIMER_OPTIONS.includes(raw) ? raw : defaultSettings.homeLeftOfTimer;
}

const HOME_AVERAGES_ORDER_OPTIONS = ["single-first", "single-last"];

function normalizeHomeAveragesOrder(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return HOME_AVERAGES_ORDER_OPTIONS.includes(raw) ? raw : defaultSettings.homeAveragesOrder;
}

const VERTICAL_TIME_LIST_ORDER_OPTIONS = ["newest-first", "newest-last"];

function normalizeVerticalTimeListOrder(rawValue) {
  const raw = String(rawValue || "").trim().toLowerCase();
  return VERTICAL_TIME_LIST_ORDER_OPTIONS.includes(raw)
    ? raw
    : defaultSettings.verticalTimeListOrder;
}

export const PUZZLE_SVG_STYLE_OPTIONS = ["color", "white", "grayscale"];

function normalizePuzzleSvgStyle(rawValue, fallback = "color") {
  const raw = String(rawValue || "").trim().toLowerCase();
  return PUZZLE_SVG_STYLE_OPTIONS.includes(raw) ? raw : fallback;
}

function normalizeSmartCubeModels(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, entry] of Object.entries(raw)) {
    const model = String(entry?.model || "").trim();
    if (key && model) out[key] = { ...entry, model };
  }
  return out;
}

function mergeSettings(input) {
  const safe = input && typeof input === "object" ? input : {};
  const normalizedHomeStatsSlots = normalizeHomeStatsSlots(safe.homeStatsSlots);

  const legacyLineSolveLimits = Object.values(normalizedHomeStatsSlots)
    .map((slot) => Number(slot?.lineSolveLimit))
    .filter((value) => Number.isFinite(value) && value >= 0);

  const fallbackHomeStatsSolveLimit =
    legacyLineSolveLimits.find((value) => value > 0) ??
    legacyLineSolveLimits[0] ??
    defaultSettings.homeStatsSolveLimit;

  const smartCubeProvider = normalizeSmartCubeProvider(safe.smartCubeProvider);
  const scrambleMode = normalizeScrambleMode(safe.scrambleMode);
  const navigationArrowStyle = normalizeNavigationArrowStyle(safe.navigationArrowStyle);
  const timerSize = normalizeTimerSize(safe.timerSize);
  const timerFont = normalizeTimerFont(safe.timerFont);
  const horizontalTimeListCols = normalizeTimeListColumns(safe.horizontalTimeListCols);
  const nonRollingTimeListCols = normalizeTimeListColumns(safe.nonRollingTimeListCols);
  const nonRollingTimeListMaxRows = normalizeNonRollingMaxRows(
    safe.nonRollingTimeListMaxRows
  );
  const statsSummaryLayout = normalizeStatsSummaryLayout(safe.statsSummaryLayout);
  const detailViewSurfaceMode = normalizeDetailViewSurfaceMode(
    safe.detailViewSurfaceMode
  );
  const playerBarTagFields = normalizePlayerBarTagFields(safe.playerBarTagFields);

  return {
    ...defaultSettings,
    ...safe,
    timerInput: normalizeTimerInput(safe.timerInput),
    smartCubeProvider,
    smartCubeModels: normalizeSmartCubeModels(safe.smartCubeModels),
    cubeColors: normalizeCubeColors(safe.cubeColors),
    navigationArrowStyle,
    homePuzzleSvgView: normalizeHomePuzzleSvgView(safe.homePuzzleSvgView),
    megaminxSvgView: normalizeMegaminxSvgView(safe.megaminxSvgView),
    mobileNavStyle: normalizeMobileNavStyle(safe.mobileNavStyle),
    scrambleMode,
    timerSize,
    timerFont,
    horizontalTimeListCols,
    nonRollingTimeListCols,
    nonRollingTimeListMaxRows,
    statsSummaryLayout,
    detailViewSurfaceMode,
    statsContainerColorMode: normalizeStatsContainerColorMode(safe.statsContainerColorMode),
    statsContainerCustomColor: normalizeStatsContainerCustomColor(
      safe.statsContainerCustomColor
    ),
    statsContainerBackground: safe.statsContainerBackground === true,
    statsContainerBackgroundOpacity: clampStatsDefault(
      safe.statsContainerBackgroundOpacity,
      2,
      50,
      defaultSettings.statsContainerBackgroundOpacity
    ),
    statsTopBarBackground: safe.statsTopBarBackground === true,
    statsHoverGrow: safe.statsHoverGrow === true,
    statsNavButtonsEnabled: safe.statsNavButtonsEnabled === true,
    tagBreakdownShowAllLabels: safe.tagBreakdownShowAllLabels === true,
    tagBreakdownStart: safe.tagBreakdownStart === "top" ? "top" : "left",
    statsDefaultFrameKind: safe.statsDefaultFrameKind === "date" ? "date" : "index",
    statsDefaultSolveCount: clampStatsDefault(safe.statsDefaultSolveCount, 5, 10000, defaultSettings.statsDefaultSolveCount),
    statsDefaultDays: clampStatsDefault(safe.statsDefaultDays, 1, 3650, defaultSettings.statsDefaultDays),
    playerBarTagFields,
    homeLeftOfTimer: normalizeHomeLeftOfTimer(safe.homeLeftOfTimer),
    homeAveragesOrder: normalizeHomeAveragesOrder(safe.homeAveragesOrder),
    homeAveragesOnSmallScreens: safe.homeAveragesOnSmallScreens === true,
    verticalTimeListOrder: normalizeVerticalTimeListOrder(safe.verticalTimeListOrder),
    verticalTimeListScroll: safe.verticalTimeListScroll !== false,
    // legacy whitePuzzleSVGs toggle only covered the best time matrix
    matrixPuzzleSvgStyle: normalizePuzzleSvgStyle(
      safe.matrixPuzzleSvgStyle,
      safe.whitePuzzleSVGs === true ? "white" : "color"
    ),
    statsSelectorPuzzleSvgStyle: normalizePuzzleSvgStyle(safe.statsSelectorPuzzleSvgStyle, "grayscale"),
    tagDefaultsByEvent: normalizeTagDefaultsByEvent(safe.tagDefaultsByEvent),
    tagDefaultsBySession: normalizeTagDefaultsBySession(safe.tagDefaultsBySession),
    homeTagVisibilityBySession: normalizeHomeTagVisibilityBySession(
      safe.homeTagVisibilityBySession
    ),
    eventKeyBindings: {
      ...defaultEventBindings,
      ...(safe.eventKeyBindings || {}),
    },
    pageKeyBindings: {
      ...defaultPageBindings,
      ...(safe.pageKeyBindings || {}),
    },
    uiKeyBindings: {
      ...defaultUiBindings,
      ...(safe.uiKeyBindings || {}),
    },
    solveKeyBindings: {
      ...defaultSolveBindings,
      ...(safe.solveKeyBindings || {}),
    },
    lastSessionByEvent:
      safe.lastSessionByEvent && typeof safe.lastSessionByEvent === "object"
        ? safe.lastSessionByEvent
        : {},
    homeStatsSolveLimit: normalizeHomeStatsSolveLimit(
      safe.homeStatsSolveLimit,
      fallbackHomeStatsSolveLimit
    ),
    homeStatsSlots: normalizedHomeStatsSlots,
    wcaImportSessionByEvent:
      safe.wcaImportSessionByEvent &&
      typeof safe.wcaImportSessionByEvent === "object"
        ? safe.wcaImportSessionByEvent
        : {},
    wcaImportSolveSource:
      typeof safe.wcaImportSolveSource === "string" &&
      safe.wcaImportSolveSource.trim()
        ? safe.wcaImportSolveSource.trim()
        : "WCA",
    wcaImportLastSyncAt:
      typeof safe.wcaImportLastSyncAt === "string"
        ? safe.wcaImportLastSyncAt
        : "",
  };
}

export const SettingsProvider = ({ children }) => {
  const [settings, setSettings] = useState(defaultSettings);

  useEffect(() => {
    const primaryColor = settings.primaryColor || defaultSettings.primaryColor;
    const playerBarColor = darkenHex(primaryColor, 0.19, "#181F23");
    const themedDetailColor = darkenHex(playerBarColor, 0.12, "#14191d");
    const detailViewSurfaceMode = normalizeDetailViewSurfaceMode(
      settings.detailViewSurfaceMode
    );
    const detailSurfaceStrong =
      detailViewSurfaceMode === "legacy"
        ? "rgba(29, 29, 29, 0.97)"
        : `rgba(${hexToRgbString(themedDetailColor, "20, 25, 29")}, 0.97)`;
    const detailSurfaceSoft =
      detailViewSurfaceMode === "legacy"
        ? "rgba(61, 61, 61, 0.8)"
        : `rgba(${hexToRgbString(themedDetailColor, "20, 25, 29")}, 0.88)`;

    document.documentElement.style.setProperty(
      "--primary-color",
      primaryColor
    );
    // Browser chrome (Safari's bars, Android's address bar) matches the theme colour.
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) themeColorMeta.setAttribute("content", primaryColor);
    document.documentElement.style.setProperty(
      "--secondary-color",
      settings.secondaryColor || defaultSettings.secondaryColor
    );
    document.documentElement.style.setProperty("--player-bar-bg", playerBarColor);
    document.documentElement.style.setProperty(
      "--player-bar-bg-rgb",
      hexToRgbString(playerBarColor, "24, 31, 35")
    );
    document.documentElement.style.setProperty(
      "--detail-surface-strong",
      detailSurfaceStrong
    );
    document.documentElement.style.setProperty(
      "--detail-surface-soft",
      detailSurfaceSoft
    );
  }, [settings.primaryColor, settings.secondaryColor, settings.detailViewSurfaceMode]);

  useEffect(() => {
    setCubeColors(settings.cubeColors);
  }, [settings.cubeColors]);

  const updateSettings = useCallback((newSettings) => {
    setSettings((prev) => mergeSettings({ ...prev, ...(newSettings || {}) }));
  }, []);

  const setAllSettings = useCallback((nextSettings) => {
    setSettings(mergeSettings(nextSettings));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(defaultSettings);
  }, []);

  const value = useMemo(
    () => ({
      settings,
      updateSettings,
      setAllSettings,
      resetSettings,
      defaultSettings,
    }),
    [settings, updateSettings, setAllSettings, resetSettings]
  );

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  );
};
