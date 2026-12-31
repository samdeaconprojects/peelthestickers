import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import "./App.css";
import Timer from "./components/Timer/Timer";
import TimeList from "./components/TimeList/TimeList";
import AveragesDisplay from "./components/AveragesDisplay/AveragesDisplay";
import useMediaQuery, { HIDE_PLAYER_BAR_QUERY } from "./hooks/useMediaQuery";
import HomeTimerSide from "./components/HomeTimerSide/HomeTimerSide";
import AverageDetailModal from "./components/Detail/AverageDetailModal";
import Profile from "./components/Profile/Profile";
import Stats from "./components/Stats/Stats";
import CompetitionPage from "./components/Competition/CompetitionPage";
import Social from "./components/Social/Social";
import SharedAverageMessage from "./components/Social/SharedAverageMessage";
import Settings from "./components/Settings/Settings";
import Navigation from "./components/Navigation/Navigation";
import PlayerBar from "./components/PlayerBar/PlayerBar";
import {
  LiveRoomHostPill,
  LiveRoomFollowBar,
  LiveRoomEventPromptModal,
} from "./components/LiveRoom/LiveRoomBar";
import HomeStatsOverlay from "./components/HomeStats/HomeStatsOverlay";
import EventSelector from "./components/EventSelector";
import { setReconPool } from "./smart/recon/stepStats";
import { algTagsFromSplits, withSplits } from "./smart/recon/splits";
import Scramble from "./components/Scramble/Scramble";
import PuzzleSVG from "./components/PuzzleSVGs/PuzzleSVG";
import SignInPopup from "./components/SignInPopup/SignInPopup";
import SearchPage from "./components/Groups/SearchPage";
import GroupPage from "./components/Groups/GroupPage";
import GroupCompPage from "./components/Groups/GroupCompPage";
import { createClubPost, getMyClubs } from "./services/clubs";
import { PrivacyPage, TermsPage } from "./components/Legal/Legal";
import AdminMetricsPage from "./components/Admin/AdminMetricsPage";
import EmailBanner from "./components/Account/EmailBanner";
import ImportBanner from "./components/Account/ImportBanner";
import { VerifyEmailPage, ResetPasswordPage } from "./components/Account/EmailActionPages";
import {
  ProfileSetupModal,
} from "./components/Onboarding/OnboardingModal";
import NameTag from "./components/Profile/NameTag";
import Detail from "./components/Detail/Detail";
import SharePostModal from "./components/Social/SharePostModal";
import { buildConversationMembers, MAX_AVATAR_MEMBERS } from "./components/Social/ConversationAvatar";
import SaveToProfileModal from "./components/Profile/SaveToProfileModal";
import {
  PROFILE_MAIN_LIST_ID,
  SAVED_STATS_LIST_ID,
  addItemToList,
  createStatList,
  normalizeStatLists,
  serializeStatLists,
} from "./utils/profileStatLists";
import TagBar from "./components/TagBar/TagBar";
import tagBadge from "./assets/Tag.svg";
import { useSettings } from "./contexts/SettingsContext";
import { DbStatusProvider } from "./contexts/DbStatusContext";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import {
  eventMatchesEventBinding,
  eventMatchesShortcut,
  isEditableTarget,
} from "./utils/keybindings";
import { getUser } from "./services/getUser";
import { getProfiles } from "./services/getProfiles";
import { createSocialEventSource } from "./services/socialEvents";
import { updateUser } from "./services/updateUser";
import { getSessions, invalidateSessionsCache } from "./services/getSessions";
import { invalidateSolveMutationCaches } from "./services/solveMutationCache";
import { CLIENT_TAB_ID } from "./services/clientTab";
import { isTimerBusy, onTimerIdle } from "./utils/timerActivity";
import { getLastNSolvesBySession, getSolvesBySession } from "./services/getSolvesBySession";
import {
  signUp as authSignUp,
  signIn as authSignIn,
  fetchMe as authFetchMe,
  clearAuthToken,
  getAuthToken,
  AUTH_EXPIRED_EVENT,
} from "./services/auth";
import { getSessionStats } from "./services/getSessionStats";
import { recomputeSessionStats as recomputeSessionStatsService } from "./services/recomputeSessionStats";
import { addSolve as addSolveToDB } from "./services/addSolve";
import { deleteSolve } from "./services/deleteSolve";
import { updateSolve } from "./services/updateSolve";
import { getPosts } from "./services/getPosts";
import { createPost } from "./services/createPost";
import { deletePost as deletePostFromDB } from "./services/deletePost";
import { createSession } from "./services/createSession";
import { createUser } from "./services/createUser";
import { getMessages } from "./services/getMessages";
import { getConversations } from "./services/getConversations";
import { updateSolvePenalty } from "./services/updateSolvePenalty";
import { getSolveWindowFromStart } from "./services/getSolveWindow";
import { sendMessage } from "./services/sendMessage";
import { getTagValues } from "./services/getTagValues";
import { getGroups } from "./services/getGroups";
import {
  openRoom,
  closeRoom,
  publishRoomScramble,
  joinRoom,
  leaveRoom,
  reportRoomSolve,
  getRoomState,
  getRoomLeaderboard,
} from "./services/liveRoom";
import { setGanCurrentScramble } from "./smart/ganScrambleProgress";
import {
  clearScrambleQueue,
  consumeScramble,
  generateRelayScrambles,
  generateScrambleForEvent,
  getScrambleQueueSnapshot,
  insertScramble,
  prependScramble,
  replaceHeadScramble,
  warmScrambleQueue,
  setGlobalScrambleMode,
} from "./services/scrambleService";

import {
  DEFAULT_EVENTS,
  getRelayEventName,
  getRelaySessionOptions,
  isRelayEventId,
} from "./defaultEvents";
import {
  addTagCatalogValue,
  collectTagSelectionOptions,
  DEFAULT_TAG_CONFIG,
  getCubeModelOptionsForEvent as getConfiguredCubeModelOptionsForEvent,
  getEventScopedAlgorithmFields,
  getTagCatalogOptionsForEvent,
  getTagChipStyle,
  getTagColorMapForEvent,
  getTagScopeEventKey,
  makeEmptyTagSelection,
  normalizeAlgorithmTagValue,
  normalizeTagConfig,
  normalizeTagCatalog,
  normalizeTagColorCatalog,
  pruneHiddenMethodScopedTags,
  sanitizeTagSelection,
  setTagColorCatalogValue,
  SHARED_TAG_FIELDS,
} from "./components/TagBar/tagUtils";
import {
  calculateAverage,
  formatTime,
} from "./components/TimeList/TimeUtils";
import {
  normalizeProfileEventKey,
  normalizeProfileEventSolvesMap,
} from "./utils/profileEventSolves";
import {
  computeTournamentState as computeTournamentStateHelper,
  playerState as tournamentPlayerState,
  matchRuleLabel as tournamentMatchRuleLabel,
} from "./utils/tournament";
import useOnlineStatus from "./hooks/useOnlineStatus";
import useOfflineQueue from "./hooks/useOfflineQueue";
import { addOfflineSolve } from "./services/offlineQueue";
import OfflineBanner from "./components/Offline/OfflineBanner";
import OfflineSolvesModal from "./components/Offline/OfflineSolvesModal";
import PracticeSaveModal from "./components/Offline/PracticeSaveModal";
import { findSmartCubeModel, rememberSmartCubeModel } from "./smart/smartCubeModelMemory";

const INITIAL_SESSIONS = {
  "222": [],
  "333": [],
  "444": [],
  "555": [],
  "666": [],
  "777": [],
  "333OH": [],
  "333BLD": [],
  RELAY: [],
};

const DEFAULT_NAV_PREFS = Object.freeze({
  lastEvent: "333",
  lastSessionByEvent: {},
  showPlayerBar: true,
});

function getNavPrefsStorageKey(userID) {
  const id = String(userID || "").trim();
  return id ? `pts.navPrefs.${id}` : "";
}

function buildLegacyDmConversationID(a, b) {
  return [String(a || "").trim(), String(b || "").trim()]
    .filter(Boolean)
    .sort()
    .join("#");
}

function encodeSharedPostPayload(payload = {}) {
  try {
    return `[sharedPost]${encodeURIComponent(JSON.stringify(payload))}`;
  } catch (error) {
    console.warn("Failed to encode shared post payload", error);
    return "[Shared post]";
  }
}

function readNavPrefs(userID, fallbackSettings = {}) {
  const fallback = {
    lastEvent:
      String(fallbackSettings?.lastEvent || "").trim() || DEFAULT_NAV_PREFS.lastEvent,
    lastSessionByEvent:
      fallbackSettings?.lastSessionByEvent &&
      typeof fallbackSettings.lastSessionByEvent === "object"
        ? fallbackSettings.lastSessionByEvent
        : DEFAULT_NAV_PREFS.lastSessionByEvent,
    showPlayerBar:
      typeof fallbackSettings?.showPlayerBar === "boolean"
        ? fallbackSettings.showPlayerBar
        : DEFAULT_NAV_PREFS.showPlayerBar,
  };

  if (typeof window === "undefined") return fallback;

  try {
    const key = getNavPrefsStorageKey(userID);
    if (!key) return fallback;

    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;

    const parsed = JSON.parse(raw);
    return {
      lastEvent:
        String(parsed?.lastEvent || "").trim() || fallback.lastEvent,
      lastSessionByEvent:
        parsed?.lastSessionByEvent && typeof parsed.lastSessionByEvent === "object"
          ? parsed.lastSessionByEvent
          : fallback.lastSessionByEvent,
      showPlayerBar:
        typeof parsed?.showPlayerBar === "boolean"
          ? parsed.showPlayerBar
          : fallback.showPlayerBar,
    };
  } catch {
    return fallback;
  }
}

// Practice solves never hit the DB until the user saves them, so the in-progress
// practice run lives in localStorage to survive a page reload.
const PRACTICE_STORAGE_KEY = "pts:practice";

function readPracticeState() {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(PRACTICE_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed?.active) return null;
    return {
      solves: Array.isArray(parsed.solves) ? parsed.solves : [],
      saveTargetSession: String(parsed.saveTargetSession || "").trim() || "main",
    };
  } catch {
    return null;
  }
}

function writePracticeState(state) {
  if (typeof window === "undefined") return;

  try {
    if (!state?.active) {
      window.localStorage.removeItem(PRACTICE_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(PRACTICE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage full or blocked: practice still works, it just won't survive a reload
  }
}

// Solves timed while signed out live only on this device. They're kept here
// so they survive a reload, and on sign-in they move into that account's
// offline queue, where the offline solves popup lets the user add them.
const GUEST_SOLVES_KEY = "pts:guestSolves";

function isGuestSolve(solve) {
  return String(solve?.solveRef || "").startsWith("LOCAL#");
}

function readGuestSolves() {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(GUEST_SOLVES_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter(isGuestSolve) : [];
  } catch {
    return [];
  }
}

function writeGuestSolves(solves) {
  if (typeof window === "undefined") return;
  try {
    if (solves.length) window.localStorage.setItem(GUEST_SOLVES_KEY, JSON.stringify(solves));
    else window.localStorage.removeItem(GUEST_SOLVES_KEY);
  } catch {
    // storage full or blocked: timing still works, it just won't survive a reload
  }
}

// The signed-out starting state: empty events plus any solves kept on this device.
function sessionsWithGuestSolves() {
  const next = Object.fromEntries(
    Object.entries(INITIAL_SESSIONS).map(([event, solves]) => [event, [...solves]])
  );
  for (const solve of readGuestSolves()) {
    const event = String(solve?.event || "").toUpperCase();
    if (!event) continue;
    next[event] = [...(next[event] || []), solve];
  }
  return next;
}

function writeNavPrefs(userID, prefs = {}) {
  if (typeof window === "undefined") return;

  try {
    const key = getNavPrefsStorageKey(userID);
    if (!key) return;
    window.localStorage.setItem(
      key,
      JSON.stringify({
        lastEvent:
          String(prefs?.lastEvent || "").trim() || DEFAULT_NAV_PREFS.lastEvent,
        lastSessionByEvent:
          prefs?.lastSessionByEvent && typeof prefs.lastSessionByEvent === "object"
            ? prefs.lastSessionByEvent
            : {},
        showPlayerBar:
          typeof prefs?.showPlayerBar === "boolean"
            ? prefs.showPlayerBar
            : DEFAULT_NAV_PREFS.showPlayerBar,
      })
    );
  } catch {
    // ignore storage failures
  }
}

const POST_SOLVE_TAG_CHORD_TIMEOUT_MS = 1200;
const POST_SOLVE_TAG_SAVE_DEBOUNCE_MS = 450;
const POST_SOLVE_TAG_MODIFIER_CODE = "Comma";
const POST_SOLVE_PLL_DIRECT_BINDINGS = {
  E: "E Perm",
  F: "F Perm",
  H: "H Perm",
  S: "Skip",
  T: "T Perm",
  V: "V Perm",
  Y: "Y Perm",
  Z: "Z Perm",
};
// Hold "," then one of these to toggle a big-cube parity tag on the last solve.
const POST_SOLVE_PARITY_BINDINGS = {
  O: "Parity_OLL",
  P: "Parity_PLL",
  X: "Parity_Edge",
};
const POST_SOLVE_PARITY_LABELS = {
  Parity_OLL: "OLL Parity",
  Parity_PLL: "PLL Parity",
  Parity_Edge: "Edge Parity",
};
// Events where the quick tag keys apply. Big cubes reach OLL/PLL via reduction.
const POST_SOLVE_TAG_EVENTS = new Set(["333", "444", "555", "666", "777"]);
const POST_SOLVE_PLL_CHORD_BINDINGS = {
  A: {
    A: "Aa Perm",
    B: "Ab Perm",
  },
  G: {
    A: "Ga Perm",
    B: "Gb Perm",
    C: "Gc Perm",
    D: "Gd Perm",
  },
  J: {
    A: "Ja Perm",
    B: "Jb Perm",
  },
  N: {
    A: "Na Perm",
    B: "Nb Perm",
  },
  R: {
    A: "Ra Perm",
    B: "Rb Perm",
  },
  U: {
    A: "Ua Perm",
    B: "Ub Perm",
  },
};

function isPostSolveTagModifierEvent(event) {
  return String(event?.code || "").trim() === POST_SOLVE_TAG_MODIFIER_CODE;
}

function consumePostSolveTagEvent(event) {
  if (!event) return;
  event.__ptsTagBindingConsumed = true;
  event.preventDefault();
  event.stopPropagation();
  if (typeof event.stopImmediatePropagation === "function") {
    event.stopImmediatePropagation();
  }
}

function getPlainLetterKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return "";
  const code = String(event.code || "").trim();
  const match = code.match(/^Key([A-Z])$/);
  if (match) return match[1];

  const key = String(event.key || "").trim().toUpperCase();
  return /^[A-Z]$/.test(key) ? key : "";
}

function getPlainDigitKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return "";

  const code = String(event.code || "").trim();
  const codeMatch = code.match(/^Digit([0-9])$/);
  if (codeMatch) return codeMatch[1];

  const key = String(event.key || "").trim();
  return /^[0-9]$/.test(key) ? key : "";
}

function formatPostSolveTagToastLabel(updates = {}) {
  for (const [field, label] of Object.entries(POST_SOLVE_PARITY_LABELS)) {
    if (!Object.prototype.hasOwnProperty.call(updates, field)) continue;
    return updates[field] ? `Tagged: ${label}` : `Cleared: ${label}`;
  }

  const pll = String(updates?.Alg_PLL || "").trim();
  if (pll) {
    if (/^skip$/i.test(pll)) return "Tagged: PLL Skip";
    return `Tagged: ${pll.replace(/\s+Perm$/i, "")}`;
  }

  const oll = String(updates?.Alg_OLL || "").trim();
  if (oll) {
    if (/^skip$/i.test(oll)) return "Tagged: OLL Skip";
    const match = oll.match(/^OLL\s+#(\d{1,2})$/i);
    if (match) return `Tagged: OLL ${match[1]}`;
    return `Tagged: ${oll}`;
  }

  return "";
}

/* -------------------------------------------------------------------------- */
/*                         SMART-CUBE SCRAMBLE HELPERS                         */
/* -------------------------------------------------------------------------- */
function expandScrambleToSteps(scramble) {
  const tokens = String(scramble || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const steps = [];

  for (const tok of tokens) {
    const t = String(tok).trim();
    if (!t) continue;

    if (t.endsWith("2")) {
      const base = t.slice(0, -1);
      if (base) {
        steps.push(base);
        steps.push(base);
      } else {
        steps.push(t);
      }
    } else {
      steps.push(t);
    }
  }

  return steps;
}

function tokenProgressToStepProgress(scramble, tokenProgress) {
  const tokens = String(scramble || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const p = Math.max(0, Math.min(tokens.length, Number(tokenProgress || 0)));

  let steps = 0;
  for (let i = 0; i < p; i++) {
    const t = tokens[i];
    steps += String(t).trim().endsWith("2") ? 2 : 1;
  }
  return steps;
}

function getCubeCollectionOptionsForEvent(cubeCollection, eventCode) {
  const ev = String(eventCode || "").trim().toUpperCase();
  const scopedEvents = new Set([ev, getTagScopeEventKey(ev)].filter(Boolean));
  const scopedOptions = new Set();

  for (const rawEntry of Array.isArray(cubeCollection) ? cubeCollection : []) {
    const entry = String(rawEntry || "").trim();
    if (!entry) continue;

    // Unscoped legacy entries can't be tied to an event, so they're left out —
    // the cube picker only lists hardware for the current puzzle.
    const match = entry.match(/^([A-Za-z0-9]+)\s*:\s*(.+)$/);
    if (!match) continue;

    const [, rawScope, rawValue] = match;
    const scope = String(rawScope || "").trim().toUpperCase();
    const value = String(rawValue || "").trim();
    if (!value) continue;

    if (scopedEvents.has(scope)) scopedOptions.add(value);
  }

  return Array.from(scopedOptions).sort((a, b) =>
    a.localeCompare(b)
  );
}

function getStoredEventTagDefaults(settings, eventKey) {
  const eventDefaults =
    settings?.tagDefaultsByEvent && typeof settings.tagDefaultsByEvent === "object"
      ? settings.tagDefaultsByEvent
      : {};
  return sanitizeTagSelection(eventDefaults?.[String(eventKey || "").trim().toUpperCase()] || {});
}

function hasStoredSessionTagDefaults(settings, eventKey, sessionID) {
  const eventDefaults =
    settings?.tagDefaultsBySession && typeof settings.tagDefaultsBySession === "object"
      ? settings.tagDefaultsBySession[String(eventKey || "").trim().toUpperCase()]
      : null;
  if (!eventDefaults || typeof eventDefaults !== "object") return false;
  return Object.prototype.hasOwnProperty.call(
    eventDefaults,
    String(sessionID || "main").trim() || "main"
  );
}

function getStoredSessionTagDefaults(settings, eventKey, sessionID) {
  const eventDefaults =
    settings?.tagDefaultsBySession && typeof settings.tagDefaultsBySession === "object"
      ? settings.tagDefaultsBySession[String(eventKey || "").trim().toUpperCase()]
      : {};
  return sanitizeTagSelection(
    eventDefaults?.[String(sessionID || "main").trim() || "main"] || {}
  );
}

function getStoredSessionTagVisibility(settings, eventKey, sessionID) {
  const eventVisibility =
    settings?.homeTagVisibilityBySession &&
    typeof settings.homeTagVisibilityBySession === "object"
      ? settings.homeTagVisibilityBySession[String(eventKey || "").trim().toUpperCase()]
      : {};
  const sessionVisibility =
    eventVisibility?.[String(sessionID || "main").trim() || "main"] &&
    typeof eventVisibility[String(sessionID || "main").trim() || "main"] === "object"
      ? eventVisibility[String(sessionID || "main").trim() || "main"]
      : {};
  return Object.fromEntries(
    Object.entries(sessionVisibility)
      .map(([field, value]) => [String(field || "").trim(), value === true])
      .filter(([field]) => SHARED_TAG_FIELDS.includes(field))
  );
}

function hasAnyStoredSessionTagValue(selection = {}) {
  return SHARED_TAG_FIELDS.some((field) => {
    if (field === "TimerInput" || field === "SolveSource") return false;
    return !!String(selection?.[field] || "").trim();
  });
}

function normalizeSharedEventKey(evt) {
  if (!evt) return "333";
  const e = String(evt).trim().toUpperCase();

  if (e === "3X3" || e === "3X3X3") return "333";
  if (e === "2X2" || e === "2X2X2") return "222";
  if (e === "4X4" || e === "4X4X4") return "444";
  if (e === "5X5" || e === "5X5X5") return "555";
  if (e === "6X6" || e === "6X6X6") return "666";
  if (e === "7X7" || e === "7X7X7") return "777";

  return e;
}

function sharedEventLabel(evt) {
  const key = normalizeSharedEventKey(evt);
  if (isRelayEventId(key)) return getRelayEventName(key) || "Relay";
  const labels = {
    "222": "2x2",
    "333": "3x3",
    "444": "4x4",
    "555": "5x5",
    "666": "6x6",
    "777": "7x7",
    "333OH": "3x3 OH",
    "333BLD": "3x3 BLD",
    "MEGAMINX": "Megaminx",
    "PYRAMINX": "Pyraminx",
    "SKEWB": "Skewb",
    "SQ1": "Square-1",
    "CLOCK": "Clock",
    "FTO": "FTO",
  };
  return labels[key] || key;
}

function getBrowserTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return String(tz || "").trim();
  } catch {
    return "";
  }
}

function parseManualSolveTimeToMs(value) {
  if (value == null) return null;

  const text = String(value).trim();
  if (!text) return null;

  if (text.includes(":")) {
    const parts = text.split(":").map((part) => Number(part));
    if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null;

    if (parts.length === 2) {
      const [minutes, seconds] = parts;
      return Math.round(minutes * 60000 + seconds * 1000);
    }

    if (parts.length === 3) {
      const [hours, minutes, seconds] = parts;
      return Math.round(hours * 3600000 + minutes * 60000 + seconds * 1000);
    }

    return null;
  }

  const seconds = Number(text);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds * 1000);
}

function summarizeSharedPlan(events = [], fallbackEvent = "333") {
  const normalized =
    Array.isArray(events) && events.length
      ? events.map(normalizeSharedEventKey).filter(Boolean)
      : [normalizeSharedEventKey(fallbackEvent)];

  const counts = new Map();

  normalized.forEach((event) => {
    counts.set(event, (counts.get(event) || 0) + 1);
  });

  const entries = Array.from(counts.entries());

  if (entries.length === 1) {
    const [event, count] = entries[0];
    return count > 1
      ? `${sharedEventLabel(event)} ×${count}`
      : sharedEventLabel(event);
  }

  return entries
    .map(([event, count]) =>
      count > 1 ? `${sharedEventLabel(event)} ×${count}` : sharedEventLabel(event)
    )
    .join(" + ");
}

function getSharedOpponentLabel(sharedSession, user) {
  if (!sharedSession) return "Opponent";

  const candidates = [
    sharedSession.opponentName,
    sharedSession.theirLabel,
    sharedSession.theirUsername,
    sharedSession.opponentUsername,
    sharedSession.otherUsername,
    sharedSession.targetUsername,
    sharedSession.opponentID,
    sharedSession.otherUserID,
    sharedSession.targetUserID,
  ].filter(Boolean);

  if (candidates.length) return String(candidates[0]);

  const creatorID = sharedSession.creatorID;
  const opponentID = sharedSession.opponentID;

  if (creatorID && user?.UserID && creatorID !== user.UserID) return creatorID;
  if (opponentID && user?.UserID && opponentID !== user.UserID) return opponentID;

  return "Opponent";
}

function getSharedOpponentColor(sharedSession) {
  return (
    sharedSession?.opponentColor ||
    sharedSession?.theirColor ||
    sharedSession?.color ||
    "#888888"
  );
}

function formatSharedTimeLabel(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return formatTime(n);
}

function getSharedSolveCount(sharedSession) {
  const planLengths = sharedSession?.participantPlans
    ? Object.values(sharedSession.participantPlans).map((plan) =>
        Array.isArray(plan?.scrambles) ? plan.scrambles.length : 0
      )
    : [];
  return Math.max(
    Array.isArray(sharedSession?.scrambles) ? sharedSession.scrambles.length : 0,
    Array.isArray(sharedSession?.creatorScrambles) ? sharedSession.creatorScrambles.length : 0,
    Array.isArray(sharedSession?.opponentScrambles) ? sharedSession.opponentScrambles.length : 0,
    0,
    ...planLengths
  );
}

function findSharedNextIndex(sharedSession, userID) {
  const total = getSharedSolveCount(sharedSession);
  if (!total) return 0;

  if (getSharedTournament(sharedSession)) {
    const ps = getTournamentPlayerState(sharedSession, userID);
    if (ps && Number.isFinite(Number(ps.nextIndex))) {
      return Math.min(Math.max(0, Number(ps.nextIndex)), total - 1);
    }
    // Nothing to solve right now (eliminated / waiting / champion) — sit on the
    // last relevant index.
    return Math.max(total - 1, 0);
  }

  for (let i = 0; i < total; i++) {
    const row = sharedSession?.roundResults?.[i] || {};
    const mine = row?.[userID];
    if (!Number.isFinite(Number(mine?.time))) return i;
  }

  return total - 1;
}

function findHostedSharedIndex(sharedSession) {
  const total = getSharedSolveCount(sharedSession);
  if (!total) return 0;

  const hostID = String(
    sharedSession?.hostID || sharedSession?.creatorID || ""
  ).trim();
  if (!hostID) return 0;

  for (let i = 0; i < total; i++) {
    const row = sharedSession?.roundResults?.[i] || {};
    const hostResult = row?.[hostID];
    if (!Number.isFinite(Number(hostResult?.time))) return i;
  }

  return Math.max(total - 1, 0);
}

function getSharedRoundParticipants(sharedSession, solveIndex, currentUserID) {
  const row = sharedSession?.roundResults?.[solveIndex] || {};
  return Object.entries(row)
    .filter(([participantID, result]) => {
      if (!participantID || participantID === currentUserID) return false;
      return Number.isFinite(Number(result?.time));
    })
    .map(([participantID, result]) => ({
      participantID,
      time: Number(result?.time),
      event: result?.event || null,
      updatedAt: result?.updatedAt || null,
    }))
    .sort((a, b) => {
      const aTs = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const bTs = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return bTs - aTs;
    });
}

function getSharedParticipantLabel(sharedSession, participantID, fallback = "Opponent") {
  if (!participantID) return fallback;

  if (participantID === sharedSession?.creatorID) {
    return (
      sharedSession?.creatorName ||
      sharedSession?.creatorUsername ||
      sharedSession?.creatorLabel ||
      participantID
    );
  }

  if (participantID === sharedSession?.opponentID) {
    return (
      sharedSession?.opponentName ||
      sharedSession?.theirLabel ||
      sharedSession?.theirUsername ||
      participantID
    );
  }

  return participantID;
}

function parseSharedUpdatePayload(text) {
  if (!String(text || "").startsWith("[sharedUpdate]")) return null;

  const raw = String(text).slice("[sharedUpdate]".length);
  const [sharedID, solveIndexRaw, timeRaw, senderID] = raw.split("|");

  const solveIndex = Number(solveIndexRaw);
  const time = Number(timeRaw);

  if (!sharedID || !senderID || !Number.isFinite(solveIndex)) return null;

  return {
    sharedID,
    solveIndex,
    time: Number.isFinite(time) ? time : null,
    senderID,
  };
}

function parseSharedExtendPayload(text) {
  if (!String(text || "").startsWith("[sharedExtend]")) return null;
  try {
    const parsed = JSON.parse(String(text).slice("[sharedExtend]".length));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseSharedAoNPayload(text) {
  if (!String(text || "").startsWith("[sharedAoN]")) return null;
  try {
    const parsed = JSON.parse(String(text).slice("[sharedAoN]".length));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseSharedRoomClosedPayload(text) {
  if (!String(text || "").startsWith("[sharedRoomClosed]")) return null;
  try {
    const parsed = JSON.parse(String(text).slice("[sharedRoomClosed]".length));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function getLatestHostedSharedMessage(messages = []) {
  return [...(Array.isArray(messages) ? messages : [])]
    .map((msg) => ({
      msg,
      payload: parseSharedAoNPayload(msg?.text),
    }))
    .filter(
      (entry) =>
        entry?.payload?.sharedID &&
        (entry?.payload?.isHosted === true ||
          String(entry?.payload?.mode || entry?.payload?.type || "").toLowerCase() ===
            "hosted")
    )
    .sort((a, b) =>
      String(a?.msg?.timestamp || a?.msg?.createdAt || "").localeCompare(
        String(b?.msg?.timestamp || b?.msg?.createdAt || "")
      )
    )
    .at(-1) || null;
}

function getLatestHostedRoomClosedMessage(messages = []) {
  return [...(Array.isArray(messages) ? messages : [])]
    .map((msg) => ({
      msg,
      payload: parseSharedRoomClosedPayload(msg?.text),
    }))
    .filter((entry) => entry?.payload?.conversationID || entry?.payload?.roomCode)
    .sort((a, b) =>
      String(a?.msg?.timestamp || a?.msg?.createdAt || "").localeCompare(
        String(b?.msg?.timestamp || b?.msg?.createdAt || "")
      )
    )
    .at(-1) || null;
}

function buildRoundResultsFromMessages(messages, sharedID) {
  const nextRoundResults = {};

  (Array.isArray(messages) ? messages : []).forEach((msg) => {
    const payload = parseSharedUpdatePayload(msg?.text);
    if (!payload || payload.sharedID !== sharedID) return;

    nextRoundResults[payload.solveIndex] = {
      ...(nextRoundResults[payload.solveIndex] || {}),
      [payload.senderID]: {
        ...(nextRoundResults[payload.solveIndex]?.[payload.senderID] || {}),
        time: payload.time,
        updatedAt:
          msg?.timestamp || msg?.createdAt || msg?.datetime || new Date().toISOString(),
      },
    };
  });

  return nextRoundResults;
}

function mergeRoundResults(baseRoundResults, incomingRoundResults) {
  const merged = { ...(baseRoundResults || {}) };

  Object.entries(incomingRoundResults || {}).forEach(([solveIndex, incomingRow]) => {
    const baseRow = merged[solveIndex] || {};
    const nextRow = { ...baseRow };

    Object.entries(incomingRow || {}).forEach(([participantID, incomingResult]) => {
      const baseResult = baseRow?.[participantID] || null;
      const incomingTs = incomingResult?.updatedAt
        ? new Date(incomingResult.updatedAt).getTime()
        : 0;
      const baseTs = baseResult?.updatedAt ? new Date(baseResult.updatedAt).getTime() : 0;

      nextRow[participantID] =
        incomingTs >= baseTs && incomingResult?.time != null
          ? incomingResult
          : baseResult || incomingResult;
    });

    merged[solveIndex] = nextRow;
  });

  return merged;
}

function applySharedExtensionsToSession(session, messages = []) {
  if (!session?.sharedID) return session;

  const extensions = (Array.isArray(messages) ? messages : [])
    .map((msg) => ({
      payload: parseSharedExtendPayload(msg?.text),
      timestamp: msg?.timestamp || msg?.createdAt || msg?.datetime || "",
    }))
    .filter((entry) => entry.payload?.sharedID === session.sharedID)
    .sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")));

  if (!extensions.length) return session;

  let next = { ...session };
  extensions.forEach(({ payload }) => {
    next = {
      ...next,
      creatorEvents: [...(next.creatorEvents || []), ...(payload.creatorEvents || [])],
      opponentEvents: [...(next.opponentEvents || []), ...(payload.opponentEvents || [])],
      creatorScrambles: [...(next.creatorScrambles || []), ...(payload.creatorScrambles || [])],
      opponentScrambles: [...(next.opponentScrambles || []), ...(payload.opponentScrambles || [])],
      events: [...(next.events || []), ...(payload.creatorEvents || payload.events || [])],
      scrambles: [...(next.scrambles || []), ...(payload.creatorScrambles || payload.scrambles || [])],
      count: Math.max(
        Number(next.count || 0),
        Number(payload.count || 0),
        [...(next.scrambles || []), ...(payload.creatorScrambles || payload.scrambles || [])].length
      ),
    };
  });

  return next;
}

function getSharedMode(session) {
  return String(session?.mode || session?.type || "average").trim().toLowerCase();
}

function getSharedTournament(session) {
  const t = session?.tournament;
  return t && typeof t === "object" && Array.isArray(t.matches) ? t : null;
}

function getTournamentState(session) {
  const tournament = getSharedTournament(session);
  if (!tournament) return null;
  return computeTournamentStateHelper(tournament, session?.roundResults || {});
}

function getTournamentPlayerState(session, userID) {
  const tournament = getSharedTournament(session);
  if (!tournament) return null;
  return tournamentPlayerState(
    tournament,
    computeTournamentStateHelper(tournament, session?.roundResults || {}),
    session?.roundResults || {},
    userID
  );
}

function isHostedSharedSession(session) {
  return getSharedMode(session) === "hosted" || session?.isHosted === true;
}

function getSharedSaveSessionID(session) {
  return String(
    session?.saveSessionID || session?.targetSessionID || (isHostedSharedSession(session) ? "main" : session?.sessionID) || "main"
  ).trim() || "main";
}

function getSharedSolveSourceLabel(session) {
  if (!session?.sharedID) return "Standard";

  if (isHostedSharedSession(session)) {
    const hostLabel = String(
      session?.hostName ||
        session?.creatorName ||
        session?.creatorUsername ||
        session?.creatorID ||
        ""
    ).trim();

    return hostLabel ? `Room - ${hostLabel}` : "Room";
  }

  // Casual shared session: opponentName already carries either the other
  // person's name (DM) or the group's name (GROUP conversation) — see
  // Social.js's loadSharedSession, which sets it from baseConversation.name.
  const withLabel = String(
    session?.opponentName || session?.theirLabel || session?.theirUsername || ""
  ).trim();

  return withLabel ? `Shared - ${withLabel}` : "Shared";
}

function getLiveRoomSolveSourceLabel(follow) {
  const hostLabel = String(follow?.hostName || follow?.hostID || "").trim();
  return hostLabel ? `Room - ${hostLabel}` : "Room";
}

function getSharedTargetWins(session) {
  const n = Number(session?.targetWins || 0);
  return Number.isFinite(n) && n > 0 ? n : 3;
}

// Head to head: "first to `setCount` sets, each set first to `roundCount` round wins".
// Falls back to the legacy single-set "first to `targetWins`" shape for old sessions.
function getSharedRoundConfig(session) {
  const rawRounds = Number(session?.roundCount || 0);
  const rawSets = Number(session?.setCount || 0);
  if (Number.isFinite(rawRounds) && rawRounds > 0 && Number.isFinite(rawSets) && rawSets > 0) {
    return { roundCount: rawRounds, setCount: rawSets };
  }
  return { roundCount: getSharedTargetWins(session), setCount: 1 };
}

// Ordered list of "you" | "them" | "tie" per solve index, oldest first.
function computeSharedRoundWinners(session, currentUserID) {
  const roundResults = session?.roundResults || {};
  const opponentID = session?.opponentID || null;
  const total = getSharedSolveCount(session);

  const winners = [];
  for (let i = 0; i < total; i += 1) {
    const row = roundResults?.[i];
    if (!row) break;
    const myTime = Number(row?.[currentUserID]?.time);
    const peers = getSharedRoundParticipants(session, i, currentUserID);
    const other =
      peers.find((entry) => entry.participantID === opponentID) || peers[0] || null;
    const theirTime = Number(other?.time);
    if (!Number.isFinite(myTime) || !Number.isFinite(theirTime)) break;
    if (myTime < theirTime) winners.push("you");
    else if (theirTime < myTime) winners.push("them");
    else winners.push("tie");
  }
  return winners;
}

function computeHeadToHeadStanding(roundWinners, roundConfig) {
  const R = Math.max(1, Number(roundConfig?.roundCount) || 1);
  const S = Math.max(1, Number(roundConfig?.setCount) || 1);

  let yourSets = 0;
  let theirSets = 0;
  let yourRoundsThisSet = 0;
  let theirRoundsThisSet = 0;
  let matchWinner = null;

  for (const w of roundWinners || []) {
    if (matchWinner) break;
    if (w === "you") yourRoundsThisSet += 1;
    else if (w === "them") theirRoundsThisSet += 1;
    else continue;

    if (yourRoundsThisSet >= R) {
      yourSets += 1;
      yourRoundsThisSet = 0;
      theirRoundsThisSet = 0;
    } else if (theirRoundsThisSet >= R) {
      theirSets += 1;
      yourRoundsThisSet = 0;
      theirRoundsThisSet = 0;
    }

    if (yourSets >= S) matchWinner = "you";
    else if (theirSets >= S) matchWinner = "them";
  }

  return {
    yourSets,
    theirSets,
    yourRoundsThisSet,
    theirRoundsThisSet,
    roundCount: R,
    setCount: S,
    isComplete: !!matchWinner,
    matchWinner,
  };
}

function computeSharedMatchStanding(session, currentUserID) {
  return computeHeadToHeadStanding(
    computeSharedRoundWinners(session, currentUserID),
    getSharedRoundConfig(session)
  );
}

function getSharedPerspective(session, userID, fallbackEvent = "333") {
  const creatorID = session?.creatorID || null;
  const isCreator = creatorID && userID ? creatorID === userID : true;

  // Group "different events per player": each member carries their own plan.
  const myPlan =
    session?.participantPlans && userID
      ? session.participantPlans[userID] || null
      : null;

  const yourEvents = myPlan?.events?.length
    ? myPlan.events
    : isCreator
    ? session?.creatorEvents || session?.events || []
    : session?.opponentEvents || session?.events || [];
  const theirEvents = isCreator
    ? session?.opponentEvents || session?.events || []
    : session?.creatorEvents || session?.events || [];

  const yourScrambles = myPlan?.scrambles?.length
    ? myPlan.scrambles
    : isCreator
    ? session?.creatorScrambles || session?.scrambles || []
    : session?.opponentScrambles || session?.scrambles || [];
  const theirScrambles = isCreator
    ? session?.opponentScrambles || session?.scrambles || []
    : session?.creatorScrambles || session?.scrambles || [];

  return {
    isCreator,
    yourEvents,
    theirEvents,
    yourScrambles,
    theirScrambles,
    yourFallbackEvent:
      myPlan?.events?.[0] ||
      (isCreator
        ? session?.creatorEvent || session?.event || fallbackEvent
        : session?.opponentEvent || session?.event || fallbackEvent),
    theirFallbackEvent: isCreator
      ? session?.opponentEvent || session?.event || fallbackEvent
      : session?.creatorEvent || session?.event || fallbackEvent,
  };
}

function buildHostedSharedSession(payload, currentSession, messages = []) {
  const creatorEvents =
    Array.isArray(payload?.creatorEvents) && payload.creatorEvents.length
      ? payload.creatorEvents
      : Array.isArray(payload?.events) && payload.events.length
      ? payload.events
      : Array.from({ length: Number(payload?.count) || 0 }, () =>
          payload?.creatorEvent || payload?.event || currentSession?.event || "333"
        );
  const opponentEvents =
    Array.isArray(payload?.opponentEvents) && payload.opponentEvents.length
      ? payload.opponentEvents
      : creatorEvents;
  const creatorScrambles =
    Array.isArray(payload?.creatorScrambles) && payload.creatorScrambles.length
      ? payload.creatorScrambles
      : Array.isArray(payload?.scrambles)
      ? payload.scrambles
      : [];
  const opponentScrambles =
    Array.isArray(payload?.opponentScrambles) && payload.opponentScrambles.length
      ? payload.opponentScrambles
      : creatorScrambles;
  const roundResults = buildRoundResultsFromMessages(messages, payload?.sharedID);

  return applySharedExtensionsToSession(
    {
      ...(currentSession || {}),
      sessionID:
        String(payload?.sharedID || "")
          .split("#")
          .slice(0, 3)
          .join("#") || currentSession?.sessionID || "main",
      sharedID: payload?.sharedID || currentSession?.sharedID || "",
      mode: payload?.mode || payload?.type || "hosted",
      type: payload?.type || payload?.mode || "hosted",
      targetWins: payload?.targetWins || null,
      roundCount: payload?.roundCount || currentSession?.roundCount || null,
      setCount: payload?.setCount || currentSession?.setCount || null,
      batchSize: payload?.batchSize || currentSession?.batchSize || null,
      saveSessionID:
        payload?.saveSessionID || currentSession?.saveSessionID || currentSession?.sessionID || "main",
      hostID:
        payload?.hostID || payload?.creatorID || currentSession?.hostID || currentSession?.creatorID || null,
      hostName:
        payload?.hostName || currentSession?.hostName || currentSession?.creatorName || null,
      roomCode: payload?.roomCode || currentSession?.roomCode || null,
      isHosted: true,
      event: creatorEvents[0] || payload?.creatorEvent || payload?.event || currentSession?.event || "333",
      events: creatorEvents,
      scrambles: creatorScrambles,
      creatorID: payload?.creatorID || currentSession?.creatorID || null,
      creatorEvent:
        payload?.creatorEvent || creatorEvents[0] || currentSession?.creatorEvent || currentSession?.event || "333",
      opponentEvent:
        payload?.opponentEvent ||
        opponentEvents[0] ||
        currentSession?.opponentEvent ||
        currentSession?.event ||
        "333",
      creatorEvents,
      opponentEvents,
      creatorScrambles,
      opponentScrambles,
      conversationID: currentSession?.conversationID || "",
      opponentID: currentSession?.opponentID || null,
      opponentName: currentSession?.opponentName || "Room",
      theirLabel: currentSession?.theirLabel || currentSession?.opponentName || "Room",
      theirUsername: currentSession?.theirUsername || currentSession?.theirLabel || "Room",
      opponentColor: currentSession?.opponentColor || "#888888",
      theirColor: currentSession?.theirColor || currentSession?.opponentColor || "#888888",
      color: currentSession?.color || currentSession?.opponentColor || "#888888",
      roundResults,
    },
    messages
  );
}

function computeSharedScore(session, currentUserID) {
  const roundResults = session?.roundResults || {};
  const opponentID = session?.opponentID || null;
  let yourWins = 0;
  let theirWins = 0;

  Object.entries(roundResults).forEach(([solveIndex, row]) => {
    const myTime = Number(row?.[currentUserID]?.time);
    const peers = getSharedRoundParticipants(session, solveIndex, currentUserID);
    const other =
      peers.find((entry) => entry.participantID === opponentID) ||
      peers[0] ||
      null;
    const theirTime = Number(other?.time);

    if (!Number.isFinite(myTime) || !Number.isFinite(theirTime)) return;
    if (myTime < theirTime) yourWins += 1;
    else if (theirTime < myTime) theirWins += 1;
  });

  return { yourWins, theirWins };
}

function shouldCompleteSharedSessionNow(session, nextIndex, currentUserID) {
  const mode = getSharedMode(session);
  if (mode === "casual" || mode === "hosted") return false;

  // Set-structured head to head is a 1-1 concept. A "head to head" in a group (or
  // one built from per-player plans) just plays out every round like an average.
  const isPairwiseH2H =
    mode === "head_to_head" && !session?.participantPlans && !!session?.opponentID;

  if (isPairwiseH2H) {
    if (computeSharedMatchStanding(session, currentUserID).isComplete) return true;
    // Safety net: match ran out of pre-generated rounds without a decisive result.
    return nextIndex >= getSharedSolveCount(session);
  }

  if (getSharedTournament(session)) {
    // Done for now = eliminated, crowned, or waiting on an opponent / next round.
    const ps = getTournamentPlayerState(session, currentUserID);
    return !ps || !Number.isFinite(Number(ps.nextIndex));
  }

  // Plain / group averages: done only once every round has my time, so starting
  // mid-way (or skipping ahead) never ends the run with rounds still open.
  return findSharedNextUnsolvedIndex(session, currentUserID, 0) === -1;
}

// First round (searching forward from `fromIndex`, then wrapping) that has no
// time from `userID`; -1 when every round is done.
function findSharedNextUnsolvedIndex(session, userID, fromIndex = 0) {
  const total = getSharedSolveCount(session);
  if (!total || !userID) return -1;
  const start = Math.min(Math.max(Number(fromIndex) || 0, 0), total);
  for (let step = 0; step < total; step += 1) {
    const i = (start + step) % total;
    const mine = session?.roundResults?.[i]?.[userID];
    if (!Number.isFinite(Number(mine?.time))) return i;
  }
  return -1;
}

function assignExplicitSolveIndices(solves, totalCount) {
  const items = Array.isArray(solves) ? solves : [];
  if (!items.length) return [];

  const count = Number(totalCount);
  if (!Number.isFinite(count) || count < items.length) return items;

  const startIndex = Math.max(count - items.length, 0);
  return items.map((solve, index) => ({
    ...solve,
    fullIndex: startIndex + index,
  }));
}

function removeSolveAndShiftIndices(solves, solveRefToDelete, deletedSolve = null) {
  const items = Array.isArray(solves) ? solves : [];
  const deletedFullIndex = Number(deletedSolve?.fullIndex);
  const hasExplicitIndices = items.every((solve) => Number.isFinite(Number(solve?.fullIndex)));

  const filtered = items.filter((solve) => solve?.solveRef !== solveRefToDelete);
  if (!hasExplicitIndices || !Number.isFinite(deletedFullIndex)) return filtered;

  return filtered.map((solve) => {
    const fullIndex = Number(solve?.fullIndex);
    if (!Number.isFinite(fullIndex) || fullIndex < deletedFullIndex) return solve;
    return {
      ...solve,
      fullIndex: fullIndex - 1,
    };
  });
}

function insertSolveAndShiftIndices(solves, insertIndex, solveToInsert) {
  const items = Array.isArray(solves) ? solves : [];
  const next = [...items];
  const boundedInsertIndex = Math.min(Math.max(Number(insertIndex) || 0, 0), next.length);
  const hasExplicitIndices = next.every((solve) => Number.isFinite(Number(solve?.fullIndex)));

  if (!hasExplicitIndices) {
    next.splice(boundedInsertIndex, 0, solveToInsert);
    return next;
  }

  let insertFullIndex = Number(solveToInsert?.fullIndex);
  if (!Number.isFinite(insertFullIndex)) {
    const nextSolve = next[boundedInsertIndex] || null;
    const prevSolve = next[boundedInsertIndex - 1] || null;
    const nextFullIndex = Number(nextSolve?.fullIndex);
    const prevFullIndex = Number(prevSolve?.fullIndex);

    if (Number.isFinite(nextFullIndex)) {
      insertFullIndex = nextFullIndex;
    } else if (Number.isFinite(prevFullIndex)) {
      insertFullIndex = prevFullIndex + 1;
    } else {
      insertFullIndex = boundedInsertIndex;
    }
  }

  const shifted = next.map((solve) => {
    const fullIndex = Number(solve?.fullIndex);
    if (!Number.isFinite(fullIndex) || fullIndex < insertFullIndex) return solve;
    return {
      ...solve,
      fullIndex: fullIndex + 1,
    };
  });

  shifted.splice(boundedInsertIndex, 0, {
    ...solveToInsert,
    fullIndex: insertFullIndex,
  });
  return shifted;
}

function getSolveMergeKey(solve) {
  if (!solve || typeof solve !== "object") return "";

  const event = String(solve?.event || solve?.Event || "").trim().toUpperCase();
  const sessionID = String(solve?.sessionID || solve?.SessionID || "main").trim() || "main";
  const createdAt = String(
    solve?.createdAt || solve?.CreatedAt || solve?.datetime || solve?.DateTime || ""
  ).trim();
  const rawTimeMs = Number(
    solve?.rawTimeMs ??
      solve?.RawTimeMs ??
      solve?.finalTimeMs ??
      solve?.FinalTimeMs ??
      solve?.time ??
      solve?.Time
  );
  const penalty = String(solve?.penalty ?? solve?.Penalty ?? "").trim().toUpperCase();

  if (event && sessionID && createdAt && Number.isFinite(rawTimeMs)) {
    return `solve:${event}|${sessionID}|${createdAt}|${Math.round(rawTimeMs)}|${penalty}`;
  }

  const solveRef = String(solve?.solveRef || solve?.SK || "").trim();
  return solveRef ? `ref:${solveRef}` : "";
}

function mergeSolveIntoListByIdentity(items, incomingSolve, preferIncoming = true) {
  const list = Array.isArray(items) ? items : [];
  const nextSolve = incomingSolve && typeof incomingSolve === "object" ? incomingSolve : null;
  if (!nextSolve) return list;

  const incomingKey = getSolveMergeKey(nextSolve);
  const incomingRef = String(nextSolve?.solveRef || "").trim();
  let didMerge = false;

  const merged = list.map((solve) => {
    const sameRef = incomingRef && String(solve?.solveRef || "").trim() === incomingRef;
    const sameIdentity = incomingKey && getSolveMergeKey(solve) === incomingKey;
    if (!sameRef && !sameIdentity) return solve;

    didMerge = true;
    const preservedFullIndex = Number.isFinite(Number(solve?.fullIndex))
      ? { fullIndex: Number(solve.fullIndex) }
      : {};

    return preferIncoming
      ? { ...solve, ...nextSolve, ...preservedFullIndex }
      : { ...nextSolve, ...solve, ...preservedFullIndex };
  });

  return didMerge ? merged : [...merged, nextSolve];
}

function isPendingSolveRef(solveRef) {
  return String(solveRef || "").startsWith("PENDING#");
}

function withPenaltyFields(solve, penalty, rawTimeMs) {
  const raw = Number.isFinite(Number(rawTimeMs))
    ? Number(rawTimeMs)
    : Number(solve?.rawTimeMs ?? solve?.finalTimeMs ?? solve?.time);
  const finalTime = penalty === "+2" ? raw + 2000 : raw;
  return {
    ...solve,
    penalty: penalty || null,
    time: penalty === "DNF" ? Number.MAX_SAFE_INTEGER : finalTime,
    rawTimeMs: raw,
    finalTimeMs: penalty === "DNF" ? null : finalTime,
    isDNF: penalty === "DNF",
  };
}

function hasPersistedSolveRef(solve) {
  const solveRef = String(solve?.solveRef || solve?.SK || "").trim();
  return solveRef.startsWith("SOLVE#");
}

function findSingleByTime(solves, targetTimeMs) {
  const target = Number(targetTimeMs);
  if (!Number.isFinite(target)) return null;

  const matches = (Array.isArray(solves) ? solves : []).filter((solve) => {
    const time = Number(solve?.time ?? solve?.finalTimeMs);
    return Number.isFinite(time) && Math.round(time) === Math.round(target);
  });

  if (!matches.length) return null;

  return matches.sort((a, b) => {
    const aTime = Number(a?.time ?? a?.finalTimeMs) || Number.MAX_SAFE_INTEGER;
    const bTime = Number(b?.time ?? b?.finalTimeMs) || Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return String(a?.createdAt || a?.datetime || "").localeCompare(
      String(b?.createdAt || b?.datetime || "")
    );
  })[0];
}

function findAverageWindowByValue(solves, count, targetAvg) {
  const items = Array.isArray(solves) ? solves : [];
  const size = Number(count);
  const target = Number(targetAvg);
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(target) || items.length < size) {
    return [];
  }

  for (let i = 0; i <= items.length - size; i += 1) {
    const slice = items.slice(i, i + size);
    const avg = computeWindowMetricValue(slice, size);
    if (typeof avg === "number" && Math.round(avg) === Math.round(target)) {
      return slice;
    }
  }

  return [];
}

function findBestSingleSolve(solves) {
  const items = (Array.isArray(solves) ? solves : []).filter((solve) =>
    Number.isFinite(Number(solve?.time ?? solve?.finalTimeMs))
  );
  if (!items.length) return null;

  return items.reduce((best, solve) => {
    if (!best) return solve;
    const bestTime = Number(best?.time ?? best?.finalTimeMs);
    const solveTime = Number(solve?.time ?? solve?.finalTimeMs);
    if (solveTime < bestTime) return solve;
    if (solveTime > bestTime) return best;
    return String(solve?.createdAt || solve?.datetime || "").localeCompare(
      String(best?.createdAt || best?.datetime || "")
    ) < 0
      ? solve
      : best;
  }, null);
}

function findWorstSingleSolve(solves) {
  const items = (Array.isArray(solves) ? solves : []).filter((solve) =>
    Number.isFinite(Number(solve?.time ?? solve?.finalTimeMs))
  );
  if (!items.length) return null;

  return items.reduce((worst, solve) => {
    if (!worst) return solve;
    const worstTime = Number(worst?.time ?? worst?.finalTimeMs);
    const solveTime = Number(solve?.time ?? solve?.finalTimeMs);
    if (solveTime > worstTime) return solve;
    if (solveTime < worstTime) return worst;
    return String(solve?.createdAt || solve?.datetime || "").localeCompare(
      String(worst?.createdAt || worst?.datetime || "")
    ) < 0
      ? solve
      : worst;
  }, null);
}

function findBestAverageWindow(solves, count) {
  const items = Array.isArray(solves) ? solves : [];
  const size = Number(count);
  if (!Number.isFinite(size) || size <= 0 || items.length < size) return [];

  let bestWindow = [];
  let bestValue = Infinity;

  for (let i = 0; i <= items.length - size; i += 1) {
    const slice = items.slice(i, i + size);
    const avg = computeWindowMetricValue(slice, size);
    if (typeof avg === "number" && Number.isFinite(avg) && avg < bestValue) {
      bestValue = avg;
      bestWindow = slice;
    }
  }

  return bestWindow;
}

function findWorstAverageWindow(solves, count) {
  const items = Array.isArray(solves) ? solves : [];
  const size = Number(count);
  if (!Number.isFinite(size) || size <= 0 || items.length < size) return [];

  let worstWindow = [];
  let worstValue = -Infinity;

  for (let i = 0; i <= items.length - size; i += 1) {
    const slice = items.slice(i, i + size);
    const avg = computeWindowMetricValue(slice, size);
    if (typeof avg === "number" && Number.isFinite(avg) && avg > worstValue) {
      worstValue = avg;
      worstWindow = slice;
    }
  }

  return worstWindow;
}

function computeWindowMetricValue(solves, count) {
  const items = Array.isArray(solves) ? solves : [];
  const size = Number(count);
  if (!Number.isFinite(size) || size <= 0 || items.length < size) return null;

  const times = items
    .map((solve) => Number(solve?.time ?? solve?.finalTimeMs))
    .filter((time) => Number.isFinite(time));

  if (times.length !== size) return null;

  if (size === 3) {
    return times.reduce((sum, time) => sum + time, 0) / size;
  }

  return calculateAverage(times, true)?.average ?? null;
}

function toFiniteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeSolve(item) {
  // The server keeps smart-cube reconstruction data beside the tags; the client
  // carries it as tags.SmartCube (that's how it's sent on save).
  const storedTags = item?.Tags || {};
  const baseTags =
    item?.SmartCube && !storedTags.SmartCube
      ? { ...storedTags, SmartCube: item.SmartCube }
      : storedTags;

  const relayLegsLocal = item?.RelayLegs || baseTags?.RelayLegs || null;
  const relayScramblesLocal =
    item?.RelayScrambles || baseTags?.RelayScrambles || null;
  const relayLegTimesLocal =
    item?.RelayLegTimes || baseTags?.RelayLegTimes || null;

  const mergedTags =
    relayLegsLocal || relayScramblesLocal || relayLegTimesLocal
      ? {
          ...baseTags,
          IsRelay: baseTags.IsRelay ?? true,
          RelayLegs: relayLegsLocal ?? baseTags.RelayLegs,
          RelayScrambles: relayScramblesLocal ?? baseTags.RelayScrambles,
          RelayLegTimes: relayLegTimesLocal ?? baseTags.RelayLegTimes,
        }
      : baseTags;

  const isDNF =
    item?.IsDNF === true ||
    item?.isDNF === true ||
    item?.Penalty === "DNF" ||
    item?.penalty === "DNF";

  const rawTimeMs = toFiniteNumber(
    item?.RawTimeMs ??
      item?.rawTimeMs ??
      item?.Time ??
      item?.time ??
      item?.ms ??
      item?.OriginalTime ??
      item?.originalTime
  );

  const explicitFinal = toFiniteNumber(item?.FinalTimeMs ?? item?.finalTimeMs);
  const finalTimeMs = isDNF
    ? null
    : explicitFinal !== null
    ? explicitFinal
    : rawTimeMs;

  return {
    solveRef: item?.SK || null,
    createdAt: item?.CreatedAt || null,
    datetime: item?.CreatedAt || item?.createdAt || null,
    sessionID: item?.SessionID || item?.sessionID || "main",

    time: isDNF ? Number.MAX_SAFE_INTEGER : finalTimeMs,
    rawTimeMs,
    finalTimeMs,
    isDNF,

    scramble: item?.Scramble || "",
    event: item?.Event || "",
    penalty: item?.Penalty ?? null,
    note: item?.Note || "",
    tags: mergedTags,

    relayLegs: relayLegsLocal,
    relayScrambles: relayScramblesLocal,
    relayLegTimes: relayLegTimesLocal,
  };
}

function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const isHomePage = location.pathname === "/";
  const { settings, updateSettings, setAllSettings } = useSettings();

  const [sessionsList, setSessionsList] = useState([]);
  const [customEvents, setCustomEvents] = useState([]);
  const [currentSession, setCurrentSession] = useState("main");
  const [currentEvent, setCurrentEvent] = useState("333");
  const [sessionStats, setSessionStats] = useState({});
  const [statsMutationTick, setStatsMutationTick] = useState(0);
  const [sharedStatsUser, setSharedStatsUser] = useState(null);
  const [sharedStatsSessions, setSharedStatsSessions] = useState({});
  const [sharedStatsSessionsList, setSharedStatsSessionsList] = useState([]);
  const [sharedStatsSessionStats, setSharedStatsSessionStats] = useState({});
  const [sharedStatsLoading, setSharedStatsLoading] = useState(false);
  const [sharedStatsDeniedReason, setSharedStatsDeniedReason] = useState("");

  const [scrambles, setScrambles] = useState({});
  const [sessions, setSessions] = useState(sessionsWithGuestSolves);
  // Other smart-cube solves, for colouring reconstruction steps by how they compare.
  useEffect(() => {
    setReconPool(sessions);
  }, [sessions]);
  const currentSessionLoadTokenRef = useRef(0);
  const deletedSolveRefsRef = useRef(new Set());
  // Penalties/deletes/tag edits made on a solve whose create request is still in flight
  // (solveRef PENDING#...). The server doesn't know that ref yet, so the edit is
  // held here and replayed against the saved solve once the create resolves.
  const pendingSolveEditsRef = useRef(new Map());
  // PENDING# ref -> saved SOLVE# ref, for UI that still holds the old ref.
  const resolvedPendingRefsRef = useRef(new Map());
  // Pending solves that were deleted while saving and then deleted server-side.
  const deletedPendingSolveRefsRef = useRef(new Set());
  const currentSessionSolveCountTotalRef = useRef(null);
  const [showPlayerBar, setShowPlayerBar] = useState(true);
  // The Terms, Privacy and email-link pages open with the player bar lowered, without
  // touching the saved preference; the toggle can still raise it there.
  const isLegalPage = [
    "/privacy",
    "/terms",
    "/verify-email",
    "/reset-password",
  ].includes(location.pathname);
  const [legalPlayerBarOpen, setLegalPlayerBarOpen] = useState(false);
  useEffect(() => {
    if (!isLegalPage) setLegalPlayerBarOpen(false);
  }, [isLegalPage]);
  const playerBarVisible = isLegalPage ? legalPlayerBarOpen : showPlayerBar;
  // Pages that only show a sign-in screen when signed out (shared stats is
  // handled where isViewingSharedStats is known).
  const isSignedInOnlyPage =
    location.pathname === "/social" ||
    location.pathname === "/profile" ||
    location.pathname.startsWith("/profile/") ||
    location.pathname.startsWith("/competition/") ||
    location.pathname === "/search" ||
    location.pathname.startsWith("/groups/");
  const setPlayerBarVisible = isLegalPage ? setLegalPlayerBarOpen : setShowPlayerBar;
  const [navPrefs, setNavPrefs] = useState(DEFAULT_NAV_PREFS);
  const [showDetail, setShowDetail] = useState(false);
  const [user, setUser] = useState(null);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const isOnline = useOnlineStatus();
  const offlineQueue = useOfflineQueue(user?.UserID);

  // Once a solve is synced (or otherwise cleared) from the offline queue -
  // e.g. via the offline solves popup - drop the
  // offline-pending flag from any matching entry still sitting in the live
  // session list so its badge disappears.
  useEffect(() => {
    const activeIds = new Set(offlineQueue.items.map((item) => item.localId));
    setSessions((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const ev of Object.keys(next)) {
        const arr = next[ev];
        if (!Array.isArray(arr) || !arr.length) continue;
        let evChanged = false;
        const nextArr = arr.map((s) => {
          if (s?.offlinePending && s?.offlineLocalId && !activeIds.has(s.offlineLocalId)) {
            evChanged = true;
            const { offlinePending, offlineLocalId, ...rest } = s;
            return { ...rest, tags: { ...(s.tags || {}), OfflinePending: false } };
          }
          return s;
        });
        if (evChanged) {
          next[ev] = nextArr;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [offlineQueue.items]);

  const [showSignInPopup, setShowSignInPopup] = useState(false);
  const [showSettingsPopup, setShowSettingsPopup] = useState(false);
  const [showPostSignUpProfileSetup, setShowPostSignUpProfileSetup] = useState(false);
  const [showManualSolveModal, setShowManualSolveModal] = useState(false);
  const [showOfflineSolvesModal, setShowOfflineSolvesModal] = useState(false);
  const [guestSolvesToReview, setGuestSolvesToReview] = useState(false);

  // Signed out: keep this device's solves (including deletes and penalties)
  // in storage so a reload doesn't lose them.
  useEffect(() => {
    if (isSignedIn) return;
    writeGuestSolves(Object.values(sessions || {}).flat().filter(isGuestSolve));
  }, [sessions, isSignedIn]);

  // Signed in: hand any solves from before sign-in to this account's offline
  // queue and take them out of the live lists, so they're only added once the
  // user chooses where they go.
  useEffect(() => {
    const userID = String(user?.UserID || "").trim();
    if (!isSignedIn || !userID) return;
    const guestSolves = readGuestSolves();
    if (!guestSolves.length) return;

    for (const solve of guestSolves) {
      try {
        addOfflineSolve(userID, {
          event: solve.event,
          sessionID: "main",
          sessionName: null,
          rawTimeMs: solve.rawTimeMs ?? solve.time,
          penalty: solve.penalty ?? null,
          scramble: solve.scramble ?? "",
          note: solve.note ?? "",
          createdAt: solve.createdAt,
          tags: solve.tags ?? {},
        });
      } catch (err) {
        console.error("Failed to move a signed-out solve to the offline queue:", err);
        return;
      }
    }
    writeGuestSolves([]);
    setSessions((prev) =>
      Object.fromEntries(
        Object.entries(prev || {}).map(([event, solves]) => [
          event,
          Array.isArray(solves) ? solves.filter((solve) => !isGuestSolve(solve)) : solves,
        ])
      )
    );
    setGuestSolvesToReview(true);
  }, [isSignedIn, user?.UserID]);

  // The account's private email and whether it's confirmed (from /auth/me,
  // never from the profile, which other users can read).
  const [accountEmail, setAccountEmail] = useState({ loaded: false, email: null, emailVerified: false });
  const [isAdmin, setIsAdmin] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] = useState("");
  useEffect(() => {
    const userID = String(user?.UserID || "").trim();
    if (!isSignedIn || !userID) {
      setAccountEmail({ loaded: false, email: null, emailVerified: false });
      setIsAdmin(false);
      return undefined;
    }
    let cancelled = false;
    authFetchMe()
      .then((me) => {
        if (cancelled || !me) return;
        setAccountEmail({ loaded: true, email: me.email || null, emailVerified: !!me.emailVerified });
        setIsAdmin(me.isAdmin === true);
      })
      .catch((err) => console.warn("Could not load account email:", err));
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, user?.UserID]);

  const handleAccountEmailChanged = useCallback((next) => {
    setAccountEmail((prev) => ({ ...prev, loaded: true, ...next }));
  }, []);

  // Open the review popup once nothing else is in the way (a new account sees
  // profile setup first).
  useEffect(() => {
    if (!guestSolvesToReview || !isSignedIn) return;
    if (showPostSignUpProfileSetup) return;
    setGuestSolvesToReview(false);
    setShowOfflineSolvesModal(true);
  }, [guestSolvesToReview, isSignedIn, showPostSignUpProfileSetup]);
  const [manualSolveTime, setManualSolveTime] = useState("");
  const [manualSolveScramble, setManualSolveScramble] = useState("");
  const [manualSolveError, setManualSolveError] = useState("");
  const [manualSolveSaving, setManualSolveSaving] = useState(false);
  const [deleteUndoState, setDeleteUndoState] = useState(null);
  const [showDeleteUndoToast, setShowDeleteUndoToast] = useState(false);
  const [postSolveTagToast, setPostSolveTagToast] = useState("");
  // After a smart-cube solve whose moves don't match the Method tag (a Roux
  // solve while CFOP is selected): { detected, tagged }.
  const [methodPrompt, setMethodPrompt] = useState(null);
  const methodPromptTimeoutRef = useRef(null);
  // After a smart cube connects: offer to switch the Cube Model tag to the one
  // remembered for it, or (first time) ask which cube it is.
  // { info, mode: "switch" | "pick", remembered, current }
  const [cubeModelPrompt, setCubeModelPrompt] = useState(null);
  const [cubeModelPromptNew, setCubeModelPromptNew] = useState("");
  const [statsSettingsContext, setStatsSettingsContext] = useState({
    eventLabel: currentEvent || "333",
    sessionLabel: currentSession || "main",
    isAllEventsMode: false,
    canRecomputeOverall: false,
    canImport: false,
    canExport: false,
    loadingOverallStats: false,
    recomputeStatusText: "",
    importBusy: false,
    exportBusy: false,
    isStatsRouteActive: false,
  });
  const [statsRecomputeRequest, setStatsRecomputeRequest] = useState(0);
  const [statsImportRequest, setStatsImportRequest] = useState(0);
  const [statsExportRequest, setStatsExportRequest] = useState(0);
  const [showStatsImportModal, setShowStatsImportModal] = useState(false);
  const [showStatsExportModal, setShowStatsExportModal] = useState(false);
  const [selectedAverageSolves, setSelectedAverageSolves] = useState([]);
  // Beside-the-timer placement needs room on the left (the column shrinks via CSS zoom
  // down to 900px); narrower screens keep both below.
  const canPlaceBesideTimer = useMediaQuery("(min-width: 900px)");
  // Phones (and phone-width windows) drop the player bar entirely; pages get the full height.
  // A group competition has its own timer, so the bar's must not run as well.
  const isGroupCompPage = /^\/groups\/[^/]+\/compete\//.test(location.pathname);
  const playerBarHasNoRoom = useMediaQuery(HIDE_PLAYER_BAR_QUERY);
  const playerBarSuppressed = playerBarHasNoRoom || isGroupCompPage;
  // The same small screens leave the averages table off unless Settings turns it on.
  const showHomeAveragesBelow =
    !playerBarHasNoRoom || settings?.homeAveragesOnSmallScreens === true;
  // Narrower than this the scramble reaches into the space the icon row needs.
  const canFitHomeTopNav = useMediaQuery("(min-width: 1081px)");
  const homeLeftOfTimer = canPlaceBesideTimer ? settings?.homeLeftOfTimer || "none" : "none";
  const [selectedAverageSolve, setSelectedAverageSolve] = useState(null);
  const [sharedSession, setSharedSession] = useState(null);
  const [sharedIndex, setSharedIndex] = useState(0);

  // "Live Room" broadcast: a host keeps solving normally with "Go Live" on,
  // and anyone who joins from their profile gets their exact scramble feed
  // plus a small leaderboard. Independent of the sharedSession/group system.
  const [liveRoomHost, setLiveRoomHost] = useState(null); // { roomID, event } | null
  const [liveRoomFollow, setLiveRoomFollow] = useState(null);
  const [liveRoomEventPrompt, setLiveRoomEventPrompt] = useState(null);
  const [liveRoomBusy, setLiveRoomBusy] = useState(false);
  const [liveRoomError, setLiveRoomError] = useState("");
  const [liveRoomSpectatorCount, setLiveRoomSpectatorCount] = useState(0);
  const [shareComposer, setShareComposer] = useState({
    isOpen: false,
    post: null,
    caption: "",
    targetType: "feed",
    availableConversations: [],
    selectedConversationID: "",
    isSubmitting: false,
    isLoadingDestinations: false,
    error: "",
  });
  const shareComposerResolveRef = useRef(null);
  const [profileSavePicker, setProfileSavePicker] = useState({
    isOpen: false,
    item: null,
    extraUpdates: null,
    isSubmitting: false,
    error: "",
  });
  const profileSaveResolveRef = useRef(null);
  const lastProfileSaveListIDsRef = useRef([SAVED_STATS_LIST_ID]);

  const [socialRefreshTick, setSocialRefreshTick] = useState(0);

  const [activeSessionObj, setActiveSessionObj] = useState(null);
  const [relayLegIndex, setRelayLegIndex] = useState(0);
  const [relayLegTimes, setRelayLegTimes] = useState([]);
  const [relayScrambles, setRelayScrambles] = useState([]);
  const [relayLegs, setRelayLegs] = useState([]);

  const [tagConfig, setTagConfig] = useState(DEFAULT_TAG_CONFIG);
  const [homeDiscoveredTagOptions, setHomeDiscoveredTagOptions] = useState({});

  const [initialPracticeState] = useState(readPracticeState);
  const [practiceMode, setPracticeMode] = useState(() => !!initialPracticeState);
  const [practiceSolves, setPracticeSolves] = useState(
    () => initialPracticeState?.solves || []
  );
  const [showPracticeExit, setShowPracticeExit] = useState(false);
  const [practiceSaveTargetSession, setPracticeSaveTargetSession] = useState(
    () => initialPracticeState?.saveTargetSession || "main"
  );

  useEffect(() => {
    writePracticeState({
      active: practiceMode,
      solves: practiceSolves,
      saveTargetSession: practiceSaveTargetSession,
    });
  }, [practiceMode, practiceSolves, practiceSaveTargetSession]);

  const [scrambleProgress, setScrambleProgress] = useState(0);
  const [scrambleProgressTotal, setScrambleProgressTotal] = useState(0);
  // Smart cube went off the scramble: the moves that put it back on track.
  const [scrambleFix, setScrambleFix] = useState([]);
  const [scrambleCopyFeedback, setScrambleCopyFeedback] = useState("idle");

  const [dbStatus, setDbStatus] = useState({
    phase: "idle",
    op: "",
    tick: 0,
  });

  const statsSharedUserID = useMemo(() => {
    if (location.pathname !== "/stats") return "";
    const raw = new URLSearchParams(location.search).get("user");
    return String(raw || "").trim();
  }, [location.pathname, location.search]);

  const isViewingSharedStats = !!statsSharedUserID && statsSharedUserID !== String(user?.UserID || "").trim();
  const hidePlayerBarSignedOut =
    !isSignedIn && (isSignedInOnlyPage || isViewingSharedStats);

  const sharedReturnTargetRef = useRef(null);
  const sharedSessionRef = useRef(sharedSession);
  const hostedRoomPromptDismissRef = useRef("");
  const currentEventRef = useRef(currentEvent);
  const displayedScrambleRef = useRef("");
  // "event::scramble" keys for scrambles loaded through the Add Solve popup, so
  // the solve done on them is tagged SolveSource "Custom Load".
  const customLoadedScramblesRef = useRef(new Set());
  const scrambleModeRef = useRef(settings?.scrambleMode || "random-state");
  const scrambleCopyTimeoutRef = useRef(null);

  const dbSuccessTimeoutRef = useRef(null);
  const dbErrorTimeoutRef = useRef(null);
  const DB_STATUS_MIN_LOADING_MS = 900;

  const settingsAutosaveTimeoutRef = useRef(null);
  const tagCatalogAutosaveTimeoutRef = useRef(null);
  const tagColorCatalogAutosaveTimeoutRef = useRef(null);
  const deleteUndoToastTimeoutRef = useRef(null);
  const postSolveTagToastTimeoutRef = useRef(null);
  const postSolveTagChordTimeoutRef = useRef(null);
  const postSolveTagSaveTimeoutRef = useRef(null);
  const postSolveTagModifierHeldRef = useRef(false);
  const pendingPostSolveTagChordRef = useRef("");
  const pendingPostSolveOllDigitsRef = useRef("");
  const pendingPostSolveTagSavesRef = useRef(new Map());
  const postSolveTagFlushChainRef = useRef(Promise.resolve());
  const currentSolvesRef = useRef([]);
  const latestCreatedSolveRef = useRef({ event: "", solveRef: "" });
  const lastSavedSettingsJsonRef = useRef("");
  const skipNextSettingsAutosaveRef = useRef(false);

  useEffect(() => {
    sharedSessionRef.current = sharedSession;
  }, [sharedSession]);

  const liveRoomFollowRef = useRef(null);
  const liveRoomHostIndexRef = useRef(-1);
  const liveRoomPublishedScrambleRef = useRef("");
  const liveRoomPollTimeoutRef = useRef(null);

  useEffect(() => {
    liveRoomFollowRef.current = liveRoomFollow;
  }, [liveRoomFollow]);

  const setDbPhase = useCallback((phase, op = "") => {
    setDbStatus((prev) => ({
      phase,
      op,
      tick: (prev.tick || 0) + 1,
    }));
  }, []);

  const runDb = useCallback(async (opLabel, fn, options = {}) => {
    const showStatus = options?.showStatus !== false;
    const minLoadingMs = options?.minLoadingMs ?? DB_STATUS_MIN_LOADING_MS;
    const loadingStartedAt = showStatus ? Date.now() : 0;

    try {
      if (showStatus) {
        if (dbSuccessTimeoutRef.current) clearTimeout(dbSuccessTimeoutRef.current);
        if (dbErrorTimeoutRef.current) clearTimeout(dbErrorTimeoutRef.current);

        setDbPhase("loading", opLabel);
      }

      const res = await fn();

      if (showStatus) {
        const elapsed = Date.now() - loadingStartedAt;
        const remaining = Math.max(0, minLoadingMs - elapsed);
        if (remaining > 0) {
          await new Promise((resolve) => setTimeout(resolve, remaining));
        }

        setDbPhase("success", opLabel);
        dbSuccessTimeoutRef.current = setTimeout(() => {
          setDbPhase("idle", "");
        }, 1250);
      }

      return res;
    } catch (err) {
      console.error(`DB op failed (${opLabel}):`, err);

      if (showStatus) {
        const elapsed = Date.now() - loadingStartedAt;
        const remaining = Math.max(0, minLoadingMs - elapsed);
        if (remaining > 0) {
          await new Promise((resolve) => setTimeout(resolve, remaining));
        }

        setDbPhase("error", opLabel);
        dbErrorTimeoutRef.current = setTimeout(() => {
          setDbPhase("idle", "");
        }, 1550);
      }

      throw err;
    }
  }, [setDbPhase]);

  useEffect(() => {
    return () => {
      if (dbSuccessTimeoutRef.current) clearTimeout(dbSuccessTimeoutRef.current);
      if (dbErrorTimeoutRef.current) clearTimeout(dbErrorTimeoutRef.current);
      if (settingsAutosaveTimeoutRef.current) clearTimeout(settingsAutosaveTimeoutRef.current);
      if (tagCatalogAutosaveTimeoutRef.current) clearTimeout(tagCatalogAutosaveTimeoutRef.current);
      if (tagColorCatalogAutosaveTimeoutRef.current) clearTimeout(tagColorCatalogAutosaveTimeoutRef.current);
      if (deleteUndoToastTimeoutRef.current) clearTimeout(deleteUndoToastTimeoutRef.current);
      if (postSolveTagSaveTimeoutRef.current) clearTimeout(postSolveTagSaveTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID) return;

    setNavPrefs((prev) => {
      const next = {
        lastEvent: String(currentEvent || "").trim() || DEFAULT_NAV_PREFS.lastEvent,
        lastSessionByEvent: {
          ...(prev?.lastSessionByEvent && typeof prev.lastSessionByEvent === "object"
            ? prev.lastSessionByEvent
            : {}),
          [String(currentEvent || "").trim() || DEFAULT_NAV_PREFS.lastEvent]:
            String(currentSession || "main").trim() || "main",
        },
        showPlayerBar,
      };

      const sameLastEvent = String(prev?.lastEvent || "") === next.lastEvent;
      const sameShowPlayerBar = Boolean(prev?.showPlayerBar) === Boolean(next.showPlayerBar);
      const prevSession =
        prev?.lastSessionByEvent?.[next.lastEvent] || "main";
      const nextSession =
        next.lastSessionByEvent?.[next.lastEvent] || "main";

      if (sameLastEvent && sameShowPlayerBar && String(prevSession) === String(nextSession)) {
        return prev;
      }

      return next;
    });
  }, [currentEvent, currentSession, isSignedIn, showPlayerBar, user?.UserID]);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID) return;
    writeNavPrefs(user.UserID, navPrefs);
  }, [isSignedIn, navPrefs, user?.UserID]);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID) return;

    const browserTimeZone = getBrowserTimeZone();
    if (!browserTimeZone) return;

    const savedTimeZone = String(
      settings?.timeZone ||
        settings?.TimeZone ||
        settings?.timezone ||
        settings?.Timezone ||
        ""
    ).trim();

    if (savedTimeZone === browserTimeZone) return;

    updateSettings({ timeZone: browserTimeZone });
  }, [isSignedIn, user?.UserID, settings?.timeZone, settings?.TimeZone, settings?.timezone, settings?.Timezone, updateSettings]);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID) return;

    const settingsJson = JSON.stringify(settings || {});

    if (skipNextSettingsAutosaveRef.current) {
      lastSavedSettingsJsonRef.current = settingsJson;
      skipNextSettingsAutosaveRef.current = false;
      return;
    }

    if (settingsJson === lastSavedSettingsJsonRef.current) return;

    if (settingsAutosaveTimeoutRef.current) {
      clearTimeout(settingsAutosaveTimeoutRef.current);
    }

    settingsAutosaveTimeoutRef.current = setTimeout(async () => {
      try {
        await updateUser(user.UserID, {
          Settings: settings,
        });
        lastSavedSettingsJsonRef.current = JSON.stringify(settings || {});
      } catch (err) {
        console.error("Failed to autosave settings:", err);
      }
    }, 500);

    return () => {
      if (settingsAutosaveTimeoutRef.current) {
        clearTimeout(settingsAutosaveTimeoutRef.current);
      }
    };
  }, [settings, isSignedIn, user?.UserID]);

  const eventKey = currentEvent;
  const tagScopeEventKey = useMemo(() => getTagScopeEventKey(eventKey), [eventKey]);

  const isRelayActive =
    activeSessionObj?.SessionType === "RELAY" &&
    relayLegs.length > 0;

  const relayCurrentEvent = isRelayActive ? relayLegs[relayLegIndex] : null;
  const relayCurrentScramble = isRelayActive
    ? relayScrambles[relayLegIndex] || ""
    : "";
  const sharedPerspective = useMemo(
    () => getSharedPerspective(sharedSession, user?.UserID, currentEvent),
    [sharedSession, user?.UserID, currentEvent]
  );
  const sharedCurrentEvent = sharedSession
    ? sharedPerspective.yourEvents?.[sharedIndex] ||
      sharedPerspective.yourFallbackEvent ||
      currentEvent
    : null;

  const liveRoomCurrentEntry = liveRoomFollow
    ? liveRoomFollow.scrambles?.[liveRoomFollow.localIndex] || null
    : null;
  const liveRoomWaitingForHost = !!(
    liveRoomFollow &&
    !liveRoomEventPrompt &&
    liveRoomFollow.localIndex >= (liveRoomFollow.scrambles?.length || 0)
  );

  const displayedScramble = useMemo(() => {
    return sharedSession
      ? sharedPerspective.yourScrambles?.[sharedIndex] || sharedSession.scrambles?.[sharedIndex] || ""
      : liveRoomFollow
      ? liveRoomCurrentEntry?.scramble || ""
      : isRelayActive
      ? relayCurrentScramble
      : scrambles[currentEvent]?.[0] || "";
  }, [
    sharedSession,
    sharedPerspective,
    sharedIndex,
    liveRoomFollow,
    liveRoomCurrentEntry,
    isRelayActive,
    relayCurrentScramble,
    scrambles,
    currentEvent,
  ]);

  const displayedSvgEvent = useMemo(() => {
    return sharedSession
      ? sharedCurrentEvent || currentEvent
      : liveRoomFollow
      ? liveRoomCurrentEntry?.event || liveRoomFollow.event || currentEvent
      : isRelayActive
      ? relayCurrentEvent
      : currentEvent;
  }, [
    sharedCurrentEvent,
    sharedSession,
    liveRoomFollow,
    liveRoomCurrentEntry,
    isRelayActive,
    relayCurrentEvent,
    currentEvent,
  ]);

  const scrambleProgressMode = "steps";

  const syncScrambleQueue = useCallback(async (event, minCount = 10) => {
    const ev = String(event || "").trim();
    if (!ev) return [];

    const cached = getScrambleQueueSnapshot(ev);
    if (cached.length > 0) {
      setScrambles((prev) => ({
        ...(prev || {}),
        [ev]: cached,
      }));

      if (cached.length >= minCount) {
        return cached;
      }

      warmScrambleQueue(ev, minCount)
        .then((refilled) => {
          setScrambles((prev) => ({
            ...(prev || {}),
            [ev]: refilled,
          }));
        })
        .catch((err) => {
          console.error(`Failed to refill scramble queue for ${ev}:`, err);
        });

      return cached;
    }

    // Only block on the next visible scramble so slower generators like 4x4
    // can populate the UI quickly while the rest of the queue warms in back.
    const immediateQueue = await warmScrambleQueue(ev, 1);
    setScrambles((prev) => ({
      ...(prev || {}),
      [ev]: immediateQueue,
    }));

    if (minCount > 1) {
      warmScrambleQueue(ev, minCount)
        .then((refilled) => {
          setScrambles((prev) => ({
            ...(prev || {}),
            [ev]: refilled,
          }));
        })
        .catch((err) => {
          console.error(`Failed to refill scramble queue for ${ev}:`, err);
        });
    }

    return immediateQueue;
  }, []);

  useEffect(() => {
    const mode = settings?.scrambleMode || "random-state";
    const previousMode = scrambleModeRef.current;

    setGlobalScrambleMode(mode);

    if (previousMode !== mode) {
      clearScrambleQueue();
    }

    scrambleModeRef.current = mode;

    syncScrambleQueue(currentEvent, 10).catch((err) => {
      console.error(`Failed to sync scramble queue for ${currentEvent}:`, err);
    });
  }, [settings?.scrambleMode, currentEvent, syncScrambleQueue]);

  useEffect(() => {
    currentEventRef.current = currentEvent;
  }, [currentEvent]);

  useEffect(() => {
    displayedScrambleRef.current = displayedScramble;
  }, [displayedScramble]);

  useEffect(() => {
    const norm = (x) =>
      String(x || "")
        .trim()
        .replace(/\s+/g, " ");

    const onProg = (e) => {
      const d = e?.detail || {};
      const s = norm(d.scramble);
      const shown = norm(displayedScramble);

      if (s && shown && s !== shown) return;

      const rawProgress = Number(d.progress || 0);

      const stepP =
        scrambleProgressMode === "steps"
          ? Math.max(0, rawProgress)
          : tokenProgressToStepProgress(displayedScramble, rawProgress);

      const totalSteps = expandScrambleToSteps(displayedScramble).length;

      setScrambleProgress(Number.isFinite(stepP) ? stepP : 0);
      setScrambleProgressTotal(Number.isFinite(totalSteps) ? totalSteps : 0);
      const fix = Array.isArray(d.fix) ? d.fix.filter((m) => typeof m === "string") : [];
      setScrambleFix((prev) => (prev.join(" ") === fix.join(" ") ? prev : fix));
    };

    window.addEventListener("pts:cubeScrambleProgress", onProg);
    return () => window.removeEventListener("pts:cubeScrambleProgress", onProg);
  }, [displayedScramble]);

  useEffect(() => {
    setScrambleProgress(0);
    setScrambleProgressTotal(expandScrambleToSteps(displayedScramble).length);
    setScrambleFix([]);
  }, [displayedScramble]);

  useEffect(() => {
    setGanCurrentScramble(displayedScramble);
  }, [displayedScramble]);

  useEffect(() => {
    if (!showManualSolveModal) return undefined;

    const onKeyDown = (event) => {
      if (event.key === "Escape" && !manualSolveSaving) {
        setShowManualSolveModal(false);
        setManualSolveError("");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showManualSolveModal, manualSolveSaving]);

  useEffect(() => {
    const onCubeSolve = (e) => {
      console.log("SMART SOLVE", e.detail);
    };

    window.addEventListener("pts:cubeSolve", onCubeSolve);
    return () => window.removeEventListener("pts:cubeSolve", onCubeSolve);
  }, []);

  const tagCatalog = useMemo(() => normalizeTagCatalog(user?.TagCatalog), [user?.TagCatalog]);
  const tagColorCatalog = useMemo(
    () => normalizeTagColorCatalog(user?.TagColorCatalog),
    [user?.TagColorCatalog]
  );

  const queueTagCatalogSave = useCallback(
    (nextCatalog) => {
      if (!user?.UserID) return;

      if (tagCatalogAutosaveTimeoutRef.current) {
        clearTimeout(tagCatalogAutosaveTimeoutRef.current);
      }

      tagCatalogAutosaveTimeoutRef.current = setTimeout(async () => {
        try {
          await updateUser(user.UserID, {
            TagCatalog: normalizeTagCatalog(nextCatalog),
          });
        } catch (err) {
          console.error("Failed to autosave tag catalog:", err);
        }
      }, 500);
    },
    [user?.UserID]
  );

  const queueTagColorCatalogSave = useCallback(
    (nextCatalog) => {
      if (!user?.UserID) return;

      if (tagColorCatalogAutosaveTimeoutRef.current) {
        clearTimeout(tagColorCatalogAutosaveTimeoutRef.current);
      }

      tagColorCatalogAutosaveTimeoutRef.current = setTimeout(async () => {
        try {
          await updateUser(user.UserID, {
            TagColorCatalog: normalizeTagColorCatalog(nextCatalog),
          });
        } catch (err) {
          console.error("Failed to autosave tag color catalog:", err);
        }
      }, 500);
    },
    [user?.UserID]
  );

  // Adds tag values to the ones offered (and filterable) for their events: [{ event, tags }].
  const rememberTagValues = useCallback(
    (entries) => {
      if (!user?.UserID) return;

      let nextCatalog = tagCatalog;
      let changed = false;

      for (const { event, tags } of entries) {
        for (const field of SHARED_TAG_FIELDS) {
          const value = String(tags?.[field] || "").trim();
          if (!event || !value) continue;
          const updated = addTagCatalogValue(nextCatalog, event, field, value);
          if (JSON.stringify(updated) !== JSON.stringify(nextCatalog)) {
            nextCatalog = updated;
            changed = true;
          }
        }
      }

      if (!changed) return;

      setUser((prev) => ({
        ...(prev || {}),
        TagCatalog: nextCatalog,
      }));
      queueTagCatalogSave(nextCatalog);
    },
    [user?.UserID, tagCatalog, queueTagCatalogSave]
  );

  const rememberTagSelectionValues = useCallback(
    (selection) => rememberTagValues([{ event: tagScopeEventKey, tags: selection }]),
    [tagScopeEventKey, rememberTagValues]
  );

  const handleCurrentTagDefaultsChange = useCallback(
    (nextSelection) => {
      const normalizedEventKey = String(tagScopeEventKey || "").trim().toUpperCase();
      if (!normalizedEventKey) return;

      const sanitized = pruneHiddenMethodScopedTags(
        sanitizeTagSelection(nextSelection),
        eventKey
      );
      const normalizedSessionID = String(currentSession || "main").trim() || "main";
      const nextEventDefaultsByEvent = {
        ...(settings?.tagDefaultsByEvent && typeof settings.tagDefaultsByEvent === "object"
          ? settings.tagDefaultsByEvent
          : {}),
      };
      const nextSessionDefaultsByEvent = {
        ...(settings?.tagDefaultsBySession && typeof settings.tagDefaultsBySession === "object"
          ? settings.tagDefaultsBySession
          : {}),
      };
      const nextEventDefaults = getStoredEventTagDefaults(settings, normalizedEventKey);
      const nextSessionDefaults = makeEmptyTagSelection();

      SHARED_TAG_FIELDS.forEach((field) => {
        if (field === "TimerInput" || field === "SolveSource") return;
        nextSessionDefaults[field] = sanitized[field];
        if (normalizedSessionID === "main") {
          nextEventDefaults[field] = sanitized[field];
        }
      });

      nextEventDefaultsByEvent[normalizedEventKey] = nextEventDefaults;

      const nextEventSessionDefaults = {
        ...(nextSessionDefaultsByEvent[normalizedEventKey] || {}),
      };

      if (hasAnyStoredSessionTagValue(nextSessionDefaults)) {
        nextEventSessionDefaults[normalizedSessionID] = nextSessionDefaults;
        nextSessionDefaultsByEvent[normalizedEventKey] = nextEventSessionDefaults;
      } else if (Object.prototype.hasOwnProperty.call(nextEventSessionDefaults, normalizedSessionID)) {
        delete nextEventSessionDefaults[normalizedSessionID];
        if (Object.keys(nextEventSessionDefaults).length > 0) {
          nextSessionDefaultsByEvent[normalizedEventKey] = nextEventSessionDefaults;
        } else {
          delete nextSessionDefaultsByEvent[normalizedEventKey];
        }
      }

      updateSettings({
        tagDefaultsByEvent: nextEventDefaultsByEvent,
        tagDefaultsBySession: nextSessionDefaultsByEvent,
      });
    },
    [currentSession, eventKey, settings, tagScopeEventKey, updateSettings]
  );

  const handleCurrentTagVisibilityChange = useCallback(
    (field, isVisible) => {
      const normalizedEventKey = String(tagScopeEventKey || "").trim().toUpperCase();
      const normalizedField = String(field || "").trim();
      const normalizedSessionID = String(currentSession || "main").trim() || "main";
      if (!normalizedEventKey || !SHARED_TAG_FIELDS.includes(normalizedField)) return;

      const nextVisibilityByEvent = {
        ...(settings?.homeTagVisibilityBySession &&
        typeof settings.homeTagVisibilityBySession === "object"
          ? settings.homeTagVisibilityBySession
          : {}),
      };
      const nextEventVisibility = {
        ...(nextVisibilityByEvent[normalizedEventKey] || {}),
      };
      const nextSessionVisibility = {
        ...(nextEventVisibility[normalizedSessionID] || {}),
      };

      nextSessionVisibility[normalizedField] = isVisible === true;
      nextEventVisibility[normalizedSessionID] = nextSessionVisibility;
      nextVisibilityByEvent[normalizedEventKey] = nextEventVisibility;

      updateSettings({
        homeTagVisibilityBySession: nextVisibilityByEvent,
      });
    },
    [currentSession, settings?.homeTagVisibilityBySession, tagScopeEventKey, updateSettings]
  );

  const currentTags = useMemo(() => {
    const base = makeEmptyTagSelection();
    const hasSessionDefaults = hasStoredSessionTagDefaults(settings, tagScopeEventKey, currentSession);
    const eventDefaults = getStoredEventTagDefaults(settings, tagScopeEventKey);
    const sessionDefaults = getStoredSessionTagDefaults(settings, tagScopeEventKey, currentSession);

    SHARED_TAG_FIELDS.forEach((field) => {
      if (field === "TimerInput" || field === "SolveSource") return;
      base[field] = hasSessionDefaults ? sessionDefaults[field] : eventDefaults[field];
    });

    base.TimerInput = String(settings?.timerInput || "Keyboard").trim() || "Keyboard";

    if (practiceMode) base.SolveSource = "Practice";
    else if (sharedSession?.sharedID) base.SolveSource = getSharedSolveSourceLabel(sharedSession);
    else if (liveRoomFollow) base.SolveSource = getLiveRoomSolveSourceLabel(liveRoomFollow);
    else if (activeSessionObj?.SessionType === "RELAY") {
      base.SolveSource = "Relay";
    } else if (String(settings?.timerInput || "").trim() === "GAN Cube") {
      base.SolveSource = "SmartCube";
    } else {
      base.SolveSource = "Standard";
    }

    return pruneHiddenMethodScopedTags(base, eventKey);
  }, [
    currentSession,
    eventKey,
    settings,
    practiceMode,
    sharedSession,
    liveRoomFollow,
    activeSessionObj?.SessionType,
    tagScopeEventKey,
  ]);

  const currentTagVisibility = useMemo(
    () => getStoredSessionTagVisibility(settings, tagScopeEventKey, currentSession),
    [currentSession, settings, tagScopeEventKey]
  );

  const currentTagColors = useMemo(
    () => getTagColorMapForEvent(tagColorCatalog, eventKey),
    [tagColorCatalog, eventKey]
  );

  const scopedCubeModelConfigOptions = useMemo(
    () => getConfiguredCubeModelOptionsForEvent(tagConfig, eventKey),
    [tagConfig, eventKey]
  );
  const currentSessionSolveCountTotal = useMemo(() => {
    const normalizedEvent = String(eventKey || "").toUpperCase();
    const sessionId = String(currentSession || "main");
    const stats = sessionStats?.[normalizedEvent]?.[sessionId];

    return (
      stats?.SolveCountTotal ??
      stats?.solveCountTotal ??
      stats?.SolveCount ??
      stats?.solveCount ??
      null
    );
  }, [currentSession, eventKey, sessionStats]);

  useEffect(() => {
    currentSessionSolveCountTotalRef.current = currentSessionSolveCountTotal;
  }, [currentSessionSolveCountTotal]);

  const homeTagConfig = useMemo(
    () => ({
      ...tagConfig,
      Fixed: {
        ...(tagConfig?.Fixed || {}),
        CubeModel: {
          ...(tagConfig?.Fixed?.CubeModel || {}),
          options: scopedCubeModelConfigOptions,
        },
      },
    }),
    [scopedCubeModelConfigOptions, tagConfig]
  );

  useEffect(() => {
    rememberTagSelectionValues(currentTags);
  }, [currentTags, rememberTagSelectionValues]);

  const buildTagPayload = (baseTags = {}) => {
    const t = currentTags || makeEmptyTagSelection();
    const payload = { ...(baseTags || {}) };

    for (const field of SHARED_TAG_FIELDS) {
      if (field === "TimerInput" || field === "SolveSource") continue;
      if (t[field]) payload[field] = t[field];
    }

    payload.TimerInput =
      payload.TimerInput || t.TimerInput || settings.timerInput || "Keyboard";

    if (!payload.SolveSource) {
      if (payload.IsShared || payload.Shared) {
        payload.SolveSource = getSharedSolveSourceLabel(sharedSession);
      }
      else if (payload.LiveRoom) payload.SolveSource = getLiveRoomSolveSourceLabel(liveRoomFollow);
      else if (payload.IsRelay) payload.SolveSource = "Relay";
      else if (payload.SmartCube) payload.SolveSource = "SmartCube";
      else payload.SolveSource = "Standard";
    }

    return payload;
  };

  const clearPendingPostSolveTagChord = useCallback(() => {
    pendingPostSolveTagChordRef.current = "";
    pendingPostSolveOllDigitsRef.current = "";
    if (postSolveTagChordTimeoutRef.current) {
      clearTimeout(postSolveTagChordTimeoutRef.current);
      postSolveTagChordTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID) return;

    const loadToken = ++currentSessionLoadTokenRef.current;
    let cancelled = false;

    const loadSolvesForCurrent = async () => {
      try {
        const normalizedEvent = eventKey.toUpperCase();
        const sessionId = currentSession || "main";

        const solves = await getLastNSolvesBySession(
          user.UserID,
          normalizedEvent,
          sessionId,
          200
        );
        if (cancelled || currentSessionLoadTokenRef.current !== loadToken) return;

        const normalizedSolves = solves
          .map(normalizeSolve)
          .filter((solve) => {
            const solveRef = String(solve?.solveRef || solve?.SK || "").trim();
            return !solveRef || !deletedSolveRefsRef.current.has(solveRef);
          });
        const existingTotalCount = currentSessionSolveCountTotalRef.current;

        setSessions((prev) => {
          const existingForEvent = Array.isArray(prev?.[eventKey]) ? prev[eventKey] : [];
          const currentSessionSolves = existingForEvent.filter((solve) => {
            if (String(solve?.sessionID || solve?.SessionID || "main") !== String(sessionId)) {
              return false;
            }
            const solveRef = String(solve?.solveRef || solve?.SK || "").trim();
            return !solveRef || !deletedSolveRefsRef.current.has(solveRef);
          });
          const otherSessions = existingForEvent.filter(
            (solve) =>
              String(solve?.sessionID || solve?.SessionID || "main") !== String(sessionId)
          );
          let mergedSolves = [...currentSessionSolves];

          normalizedSolves.forEach((solve) => {
            mergedSolves = mergeSolveIntoListByIdentity(mergedSolves, solve, true);
          });

          const normalizedCurrentSessionSolves = assignExplicitSolveIndices(
            mergedSolves.sort((a, b) => {
              const ta = new Date(a?.datetime || "").getTime();
              const tb = new Date(b?.datetime || "").getTime();
              return ta - tb;
            }),
            existingTotalCount
          );

          const nextEventSolves = [...otherSessions, ...normalizedCurrentSessionSolves].sort((a, b) => {
            const ta = new Date(a?.datetime || "").getTime();
            const tb = new Date(b?.datetime || "").getTime();
            return ta - tb;
          });

          return {
            ...prev,
            [eventKey]: nextEventSolves,
          };
        });
      } catch (err) {
        if (cancelled || currentSessionLoadTokenRef.current !== loadToken) return;
        console.error("Error loading solves for current event/session:", err);
      }
    };

    loadSolvesForCurrent();

    return () => {
      cancelled = true;
    };
  }, [currentSession, eventKey, isSignedIn, normalizeSolve, user?.UserID]);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID || practiceMode) return;

    let cancelled = false;

    (async () => {
      try {
        const normalizedEvent = String(eventKey || "").toUpperCase();
        const sessionId = String(currentSession || "main");
        const stats = await getSessionStats(user.UserID, normalizedEvent, sessionId);

        if (cancelled) return;

        setSessionStats((prev) => ({
          ...(prev || {}),
          [normalizedEvent]: {
            ...(prev?.[normalizedEvent] || {}),
            [sessionId]: stats || null,
          },
        }));

        setSessionsList((prev) =>
          Array.isArray(prev)
            ? prev.map((session) =>
                String(session?.Event || "").toUpperCase() === normalizedEvent &&
                String(session?.SessionID || "main") === sessionId
                  ? {
                      ...session,
                      Stats: stats || null,
                    }
                  : session
              )
            : prev
        );
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to refresh session stats for home summary:", err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isSignedIn,
    user?.UserID,
    eventKey,
    currentSession,
    practiceMode,
    statsMutationTick,
    location.pathname,
  ]);

  // ---------------------------------------------------------------------------
  // Multi-device sync. The server pushes "sync" events on the user's notification
  // stream whenever solves or sessions change (see publishSolveSync in server.js).
  // Changes from this tab are ignored (X-PTS-Client echo). Everything is batched,
  // and held while the timer is mid-solve so the screen never shifts during a solve.
  // A tab coming back into view, or the stream reconnecting, re-checks the current
  // session to catch anything missed while asleep.
  // ---------------------------------------------------------------------------
  const syncContextRef = useRef({});
  syncContextRef.current = {
    userID: isSignedIn ? user?.UserID || null : null,
    eventKey,
    currentSession: String(currentSession || "main"),
  };
  const pendingSyncRef = useRef(null);
  const syncFlushTimerRef = useRef(null);
  const lastCatchUpAtRef = useRef(0);

  const getPendingSync = () => {
    if (!pendingSyncRef.current) {
      pendingSyncRef.current = {
        all: false,
        sessions: false,
        reconcileScopes: new Map(),
        items: [],
        statsByScope: new Map(),
        refreshStats: false,
      };
    }
    return pendingSyncRef.current;
  };

  // Re-reads the current session (newest 200 + stats) and makes local state match:
  // adds/updates what the server has and drops solves in that window the server no
  // longer has (deleted or moved elsewhere). Unsaved local solves are never dropped.
  const reconcileCurrentSessionFromServer = useCallback(async () => {
    const ctx = syncContextRef.current;
    const userID = ctx.userID;
    if (!userID) return;
    const evKey = ctx.eventKey;
    const normalizedEvent = String(evKey || "").toUpperCase();
    const sessionId = ctx.currentSession;

    invalidateSolveMutationCaches(userID, [{ event: normalizedEvent, sessionID: sessionId }]);

    let stats;
    let fetched;
    try {
      [stats, fetched] = await Promise.all([
        getSessionStats(userID, normalizedEvent, sessionId),
        getLastNSolvesBySession(userID, normalizedEvent, sessionId, 200),
      ]);
    } catch (err) {
      console.warn("Sync: failed to refresh current session:", err);
      return;
    }

    const after = syncContextRef.current;
    if (after.userID !== userID || after.eventKey !== evKey || after.currentSession !== sessionId) {
      return;
    }

    const totalCount =
      stats?.SolveCountTotal ?? stats?.solveCountTotal ?? stats?.SolveCount ?? stats?.solveCount ?? null;

    setSessionStats((prev) => ({
      ...(prev || {}),
      [normalizedEvent]: {
        ...(prev?.[normalizedEvent] || {}),
        [sessionId]: stats || null,
      },
    }));

    const fetchedSolves = (Array.isArray(fetched) ? fetched : [])
      .map(normalizeSolve)
      .filter((solve) => !deletedSolveRefsRef.current.has(String(solve?.solveRef || "").trim()));
    const fetchedRefs = new Set(fetchedSolves.map((solve) => String(solve?.solveRef || "")).filter(Boolean));
    const fetchedKeys = new Set(fetchedSolves.map(getSolveMergeKey).filter(Boolean));
    const timeOf = (solve) => new Date(solve?.datetime || "").getTime();
    const fetchedTimes = fetchedSolves.map(timeOf).filter(Number.isFinite);
    const newestFetched = fetchedTimes.length ? Math.max(...fetchedTimes) : -Infinity;
    // Fewer than asked for means this is the whole session.
    const oldestCovered =
      fetchedSolves.length >= 200 && fetchedTimes.length ? Math.min(...fetchedTimes) : -Infinity;
    const sessionOf = (solve) => String(solve?.sessionID || solve?.SessionID || "main");

    setSessions((prev) => {
      const existing = Array.isArray(prev?.[evKey]) ? prev[evKey] : [];
      const others = existing.filter((solve) => sessionOf(solve) !== sessionId);
      const kept = existing.filter((solve) => {
        if (sessionOf(solve) !== sessionId) return false;
        const ref = String(solve?.solveRef || "");
        if (!ref.startsWith("SOLVE#")) return true; // still saving / offline: keep
        if (fetchedRefs.has(ref) || fetchedKeys.has(getSolveMergeKey(solve))) return true;
        const t = timeOf(solve);
        if (!Number.isFinite(t)) return true;
        if (t > newestFetched) return true; // saved after the server read
        if (t < oldestCovered) return true; // older than the window we checked
        return false; // the server no longer has it here
      });

      let merged = kept;
      fetchedSolves.forEach((solve) => {
        merged = mergeSolveIntoListByIdentity(merged, solve, true);
      });
      merged.sort((a, b) => timeOf(a) - timeOf(b));
      const indexed = assignExplicitSolveIndices(merged, totalCount);

      return {
        ...(prev || {}),
        [evKey]: [...others, ...indexed].sort((a, b) => timeOf(a) - timeOf(b)),
      };
    });
  }, []);

  const flushPendingSync = useCallback(async () => {
    if (syncFlushTimerRef.current) {
      clearTimeout(syncFlushTimerRef.current);
      syncFlushTimerRef.current = null;
    }
    const pending = pendingSyncRef.current;
    if (!pending) return;
    // Mid-solve: try again when the timer goes idle (see onTimerIdle below).
    if (isTimerBusy()) return;
    pendingSyncRef.current = null;

    const ctx = syncContextRef.current;
    const userID = ctx.userID;
    if (!userID) return;
    const currentEvent = String(ctx.eventKey || "").toUpperCase();
    const currentSid = ctx.currentSession;
    const currentScopeKey = `${currentEvent}|${currentSid}`;

    if (pending.all) {
      invalidateSolveMutationCaches(userID);
    } else {
      const scopes = [
        ...pending.reconcileScopes.values(),
        ...pending.items.map((item) => ({ event: item.Event, sessionID: item.SessionID })),
        ...Array.from(pending.statsByScope.keys()).map((key) => {
          const [event, sessionID] = key.split("|");
          return { event, sessionID };
        }),
      ];
      if (scopes.length) invalidateSolveMutationCaches(userID, scopes);
    }

    // Session list (new / renamed / deleted sessions or events).
    if (pending.sessions) {
      invalidateSessionsCache(userID);
      try {
        const items = await getSessions(userID, { force: true });
        if (syncContextRef.current.userID === userID && Array.isArray(items)) {
          setSessionsList(items);
          setSessionStats((prev) => {
            const next = { ...(prev || {}) };
            for (const session of items) {
              const ev = String(session?.Event || "").toUpperCase();
              const sid = String(session?.SessionID || "main");
              if (!ev) continue;
              next[ev] = { ...(next[ev] || {}), [sid]: session?.Stats ?? next[ev]?.[sid] ?? null };
            }
            return next;
          });
        }
      } catch (err) {
        console.warn("Sync: failed to refresh sessions:", err);
      }
    }

    // Stats that arrived with new solves: no read needed.
    if (pending.statsByScope.size) {
      setSessionStats((prev) => {
        const next = { ...(prev || {}) };
        for (const [key, stats] of pending.statsByScope) {
          const [ev, sid] = key.split("|");
          next[ev] = { ...(next[ev] || {}), [sid]: stats };
        }
        return next;
      });
      setSessionsList((prev) =>
        Array.isArray(prev)
          ? prev.map((session) => {
              const key = `${String(session?.Event || "").toUpperCase()}|${String(session?.SessionID || "main")}`;
              return pending.statsByScope.has(key) ? { ...session, Stats: pending.statsByScope.get(key) } : session;
            })
          : prev
      );
    }

    const needsCurrentReconcile = pending.all || pending.reconcileScopes.has(currentScopeKey);

    // Scopes that aren't on screen: forget their cached solves so the next visit loads
    // them fresh (they may have lost solves to a delete or move).
    const staleScopeKeys = new Set(
      pending.all
        ? []
        : Array.from(pending.reconcileScopes.keys()).filter((key) => key !== currentScopeKey)
    );

    // New / edited solve items sent with the event.
    const items = needsCurrentReconcile ? [] : pending.items;

    if (pending.all || staleScopeKeys.size || items.length) {
      setSessions((prev) => {
        const next = { ...(prev || {}) };
        for (const key of Object.keys(next)) {
          const ev = String(key).toUpperCase();
          const list = Array.isArray(next[key]) ? next[key] : null;
          if (!list) continue;

          let updated = list;
          if (pending.all) {
            if (ev !== currentEvent) {
              updated = [];
            } else {
              updated = list.filter(
                (solve) => String(solve?.sessionID || solve?.SessionID || "main") === currentSid
              );
            }
          } else if (staleScopeKeys.size) {
            updated = list.filter(
              (solve) =>
                !staleScopeKeys.has(`${ev}|${String(solve?.sessionID || solve?.SessionID || "main")}`) ||
                !String(solve?.solveRef || "").startsWith("SOLVE#")
            );
          }

          const itemsForEvent = items.filter((item) => String(item?.Event || "").toUpperCase() === ev);
          if (itemsForEvent.length) {
            itemsForEvent.forEach((item) => {
              const solve = normalizeSolve(item);
              const ref = String(solve?.solveRef || "");
              if (ref && deletedSolveRefsRef.current.has(ref)) return;
              updated = mergeSolveIntoListByIdentity(updated, solve, true);
            });
            updated = [...updated].sort(
              (a, b) => new Date(a?.datetime || "").getTime() - new Date(b?.datetime || "").getTime()
            );
            // New solves in the session on screen get explicit indices from the fresh count.
            if (ev === currentEvent) {
              const stats = pending.statsByScope.get(currentScopeKey);
              const total =
                stats?.SolveCountTotal ?? stats?.solveCountTotal ?? stats?.SolveCount ?? stats?.solveCount;
              if (Number.isFinite(Number(total))) {
                const inSession = (solve) =>
                  String(solve?.sessionID || solve?.SessionID || "main") === currentSid;
                const indexed = assignExplicitSolveIndices(updated.filter(inSession), Number(total));
                updated = [...updated.filter((solve) => !inSession(solve)), ...indexed].sort(
                  (a, b) => new Date(a?.datetime || "").getTime() - new Date(b?.datetime || "").getTime()
                );
              }
            }
          }

          if (updated !== list) next[key] = updated;
        }
        return next;
      });
    }

    if (needsCurrentReconcile) {
      await reconcileCurrentSessionFromServer();
    }

    // Stats page, tag stats, home overall stats: refetch through the invalidated caches.
    setStatsMutationTick((t) => t + 1);
  }, [reconcileCurrentSessionFromServer]);

  const scheduleSyncFlush = useCallback(
    (delayMs = 250) => {
      if (syncFlushTimerRef.current) clearTimeout(syncFlushTimerRef.current);
      syncFlushTimerRef.current = setTimeout(() => {
        syncFlushTimerRef.current = null;
        flushPendingSync();
      }, delayMs);
    },
    [flushPendingSync]
  );

  const handleSyncEvent = useCallback(
    (payload) => {
      if (!payload || typeof payload !== "object") return;
      if (payload.sourceClientID && payload.sourceClientID === CLIENT_TAB_ID) return;

      const pending = getPendingSync();

      if (payload.type === "sessions.changed") {
        pending.sessions = true;
        scheduleSyncFlush();
        return;
      }
      if (payload.type !== "solves.changed") return;

      const op = String(payload.op || "");
      const scopes = Array.isArray(payload.scopes) ? payload.scopes : [];
      const items = Array.isArray(payload.items) ? payload.items : [];

      if (payload.allScopes) pending.all = true;

      if (op === "delete") {
        (Array.isArray(payload.solveRefs) ? payload.solveRefs : []).forEach((ref) => {
          if (ref) deletedSolveRefsRef.current.add(String(ref));
        });
      }

      const itemsUsable = (op === "add" || op === "update") && items.length > 0 && !payload.itemsOmitted;
      if (itemsUsable) {
        pending.items.push(...items);
        if (op === "add" && payload.sessionStats && scopes[0]) {
          pending.statsByScope.set(
            `${String(scopes[0].event).toUpperCase()}|${String(scopes[0].sessionID || "main")}`,
            payload.sessionStats
          );
        }
      } else {
        scopes.forEach((scope) => {
          const key = `${String(scope?.event || "").toUpperCase()}|${String(scope?.sessionID || "main")}`;
          pending.reconcileScopes.set(key, scope);
        });
        if (!scopes.length) pending.all = true;
      }

      scheduleSyncFlush();
    },
    [scheduleSyncFlush]
  );

  // Solves saved from a group competition reach the lists and stats here the
  // same way ones from another device do. op: "add" | "update".
  const handleGroupCompSolve = useCallback(
    (op, res) => {
      const item = res?.item;
      if (!item) return;
      handleSyncEvent({
        type: "solves.changed",
        op,
        scopes: [{ event: item.Event, sessionID: item.SessionID }],
        items: [item],
        sessionStats: res.sessionStats || null,
      });
    },
    [handleSyncEvent]
  );

  // Catch up after sleep / a backgrounded tab / a dropped stream (at most every 5s).
  const requestSyncCatchUp = useCallback(() => {
    const now = Date.now();
    if (now - lastCatchUpAtRef.current < 5000) return;
    lastCatchUpAtRef.current = now;
    const ctx = syncContextRef.current;
    if (!ctx.userID) return;
    const pending = getPendingSync();
    pending.sessions = true;
    pending.reconcileScopes.set(`${String(ctx.eventKey || "").toUpperCase()}|${ctx.currentSession}`, {
      event: String(ctx.eventKey || "").toUpperCase(),
      sessionID: ctx.currentSession,
    });
    scheduleSyncFlush(0);
  }, [scheduleSyncFlush]);

  useEffect(() => {
    if (!isSignedIn || !user?.UserID) return undefined;

    let source = null;
    let connectedOnce = false;
    let closed = false;

    const open = () => {
      if (closed) return;
      if (source) source.close();
      source = createSocialEventSource(user.UserID, {
        onSync: handleSyncEvent,
        onEvent: (payload) => {
          if (payload?.type !== "stream.connected") return;
          // The first connect is the normal page load; later ones mean we were away.
          if (connectedOnce) requestSyncCatchUp();
          connectedOnce = true;
        },
      });
    };

    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      // EventSource gives up after an HTTP error; reopen it.
      if (!source || source.readyState === 2) open();
      requestSyncCatchUp();
    };

    open();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onVisibility);
    const stopIdle = onTimerIdle(() => {
      if (pendingSyncRef.current) scheduleSyncFlush(0);
    });

    return () => {
      closed = true;
      if (source) source.close();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onVisibility);
      stopIdle();
      if (syncFlushTimerRef.current) {
        clearTimeout(syncFlushTimerRef.current);
        syncFlushTimerRef.current = null;
      }
      pendingSyncRef.current = null;
    };
  }, [isSignedIn, user?.UserID, handleSyncEvent, requestSyncCatchUp, scheduleSyncFlush]);

  const adjustSessionSolveCount = useCallback((eventCode, sessionID, delta, fallbackBase = 0) => {
    const ev = String(eventCode || "").toUpperCase();
    const sid = String(sessionID || "main");
    const change = Number(delta);

    if (!ev || !Number.isFinite(change) || change === 0) return;

    setSessionStats((prev) => {
      const prevEventStats = prev?.[ev] || {};
      const prevSessionStats = prevEventStats?.[sid] || null;
      const baseCount = Number(
        prevSessionStats?.SolveCountTotal ??
          prevSessionStats?.solveCountTotal ??
          prevSessionStats?.SolveCount ??
          prevSessionStats?.solveCount ??
          fallbackBase ??
          0
      );
      const nextCount = Math.max(0, baseCount + change);

      return {
        ...(prev || {}),
        [ev]: {
          ...prevEventStats,
          [sid]: {
            ...(prevSessionStats || {}),
            SolveCountTotal: nextCount,
          },
        },
      };
    });
  }, []);

  const mergeCanonicalSessionStats = useCallback(
    (eventCode, sessionID, stats) => {
      const ev = String(eventCode || "").toUpperCase();
      const sid = String(sessionID || "main");
      if (!ev || !sid) return;

      setSessionStats((prev) => ({
        ...(prev || {}),
        [ev]: {
          ...(prev?.[ev] || {}),
          [sid]: stats || null,
        },
      }));

      setSessionsList((prev) =>
        Array.isArray(prev)
          ? prev.map((session) =>
              String(session?.Event || "").toUpperCase() === ev &&
              String(session?.SessionID || "main") === sid
                ? {
                    ...session,
                    Stats: stats || null,
                  }
                : session
            )
          : prev
      );
    },
    []
  );

  const closeOfflineSolvesModal = useCallback(() => setShowOfflineSolvesModal(false), []);

  // The offline popup dropped a queued solve - or added it somewhere other
  // than where it was timed - so its optimistic entry no longer belongs in
  // the live session list.
  const dropOfflinePendingSolve = useCallback(
    (localId) => {
      if (!localId) return;
      for (const ev of Object.keys(sessions || {})) {
        const match = (sessions[ev] || []).find((s) => s?.offlineLocalId === localId);
        if (!match) continue;
        setSessions((prev) => ({
          ...prev,
          [ev]: (prev[ev] || []).filter((s) => s?.offlineLocalId !== localId),
        }));
        adjustSessionSolveCount(ev, match.sessionID || "main", -1, sessions[ev]?.length || 0);
        return;
      }
    },
    [sessions, adjustSessionSolveCount]
  );

  const handleOfflineSolveRemoved = useCallback(
    (entry) => dropOfflinePendingSolve(entry?.localId),
    [dropOfflinePendingSolve]
  );

  const handleOfflineSolveSynced = useCallback(
    (entry, res) => {
      const ev = String(entry?.event || "").toUpperCase();
      const sid = String(entry?.sessionID || "main");
      const savedSolve = res?.item ? normalizeSolve(res.item) : null;

      const pending = (sessions[ev] || []).find((s) => s?.offlineLocalId === entry?.localId);
      const stayedPut = !!pending && String(pending.sessionID || "main") === sid;

      if (stayedPut) {
        // Same event/session it was timed in: swap the optimistic entry for
        // the saved one in place. (Without a returned item, the queue effect
        // above just clears its pending flag.)
        if (savedSolve) {
          setSessions((prev) => ({
            ...prev,
            [ev]: (prev[ev] || []).map((s) => {
              if (s?.offlineLocalId !== entry.localId) return s;
              const { offlinePending, offlineLocalId, ...rest } = s;
              return {
                ...rest,
                ...savedSolve,
                ...(Number.isFinite(Number(s?.fullIndex)) ? { fullIndex: Number(s.fullIndex) } : {}),
              };
            }),
          }));
        }
      } else {
        dropOfflinePendingSolve(entry?.localId);
        if (savedSolve && ev === String(currentEvent || "").toUpperCase() && sid === String(currentSession || "main")) {
          setSessions((prev) => ({
            ...prev,
            [ev]: mergeSolveIntoListByIdentity(prev?.[ev] || [], savedSolve, true),
          }));
        }
      }

      if (res?.sessionStats) mergeCanonicalSessionStats(ev, sid, res.sessionStats);
    },
    [sessions, currentEvent, currentSession, dropOfflinePendingSolve, mergeCanonicalSessionStats]
  );

  useEffect(() => {
    if (!isSignedIn || !user?.UserID || !eventKey) {
      setHomeDiscoveredTagOptions({});
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const valuesByField = await getTagValues(user.UserID, {
          event: eventKey,
        });

        if (!cancelled) {
          setHomeDiscoveredTagOptions(valuesByField || {});
        }
      } catch (err) {
        console.error("Failed loading tag values for home selector:", err);
        if (!cancelled) setHomeDiscoveredTagOptions({});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, user?.UserID, eventKey, currentSession]);

  useEffect(() => {
    if (!sharedSession) return;

    const { sessionID } = sharedSession;
    const perspective = getSharedPerspective(sharedSession, user?.UserID, currentEvent);
    const nextSharedEvent =
      perspective.yourEvents?.[sharedIndex] || perspective.yourFallbackEvent || "333";
    const nextSessionID = isHostedSharedSession(sharedSession)
      ? getSharedSaveSessionID(sharedSession)
      : sessionID || "main";

    setCurrentEvent(nextSharedEvent);
    setCurrentSession(nextSessionID);
    setShowPlayerBar(true);

    console.log("Loaded Shared Session:", sessionID, "saveTarget:", nextSessionID);
  }, [sharedIndex, sharedSession, user?.UserID, currentEvent]);

  useEffect(() => {
    const isRelay = activeSessionObj?.SessionType === "RELAY";

    if (!isRelay) return;

    const legs = Array.isArray(activeSessionObj?.RelayLegs)
      ? activeSessionObj.RelayLegs
      : [];

    setRelayLegs(legs);
    setRelayLegIndex(0);
    setRelayLegTimes([]);

    let cancelled = false;

    (async () => {
      try {
        const generated = await generateRelayScrambles(legs);
        if (cancelled) return;
        setRelayScrambles(generated);
      } catch (err) {
        console.error("Failed to generate relay scrambles:", err);
        if (!cancelled) setRelayScrambles([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentEvent, currentSession, activeSessionObj]);

  const preloadScrambles = useCallback(
    async (event) => {
      await syncScrambleQueue(event, 10);
    },
    [syncScrambleQueue]
  );

  const getNextScramble = useCallback(
    async (eventOverride = null) => {
      const ev = eventOverride || currentEventRef.current;
      const { scramble, queue } = await consumeScramble(ev);

      setScrambles((prev) => ({
        ...(prev || {}),
        [ev]: queue,
      }));

      warmScrambleQueue(ev, 10)
        .then((refilled) => {
          setScrambles((prev) => ({
            ...(prev || {}),
            [ev]: refilled,
          }));
        })
        .catch((err) => {
          console.error(`Failed to refill scramble queue for ${ev}:`, err);
        });

      return scramble;
    },
    []
  );

  const skipToNextScramble = useCallback(
    async (eventOverride = null) => {
      const ev = eventOverride || currentEventRef.current;
      const { queue } = await replaceHeadScramble(ev);

      setScrambles((prev) => ({
        ...(prev || {}),
        [ev]: queue,
      }));

      warmScrambleQueue(ev, 10)
        .then((refilled) => {
          setScrambles((prev) => ({
            ...(prev || {}),
            [ev]: refilled,
          }));
        })
        .catch((err) => {
          console.error(`Failed to refill scramble queue for ${ev}:`, err);
        });
    },
    []
  );

  const resetRelaySet = useCallback(async () => {
    const legs = Array.isArray(relayLegs) ? relayLegs : [];
    if (!legs.length) return;

    setRelayLegIndex(0);
    setRelayLegTimes([]);

    try {
      const generated = await generateRelayScrambles(legs);
      setRelayScrambles(generated);
    } catch (err) {
      console.error("Failed to reset relay scrambles:", err);
      setRelayScrambles([]);
    }
  }, [relayLegs]);

  const extendCasualSharedSession = useCallback(
    async (session, batchSize = null) => {
      if (!session?.sharedID) return session;

      const size = Math.max(5, Number(batchSize || session?.batchSize || 25) || 25);
      const perspective = getSharedPerspective(session, user?.UserID, currentEvent);
      const baseEvent = normalizeSharedEventKey(
        perspective.yourFallbackEvent || session?.event || currentEvent || "333"
      );
      const creatorEvents = [];
      const opponentEvents = [];
      const creatorScrambles = [];
      const opponentScrambles = [];

      for (let i = 0; i < size; i += 1) {
        const scramble = await generateScrambleForEvent(baseEvent);
        creatorEvents.push(baseEvent);
        opponentEvents.push(baseEvent);
        creatorScrambles.push(scramble);
        opponentScrambles.push(scramble);
      }

      const payload = {
        sharedID: session.sharedID,
        count: getSharedSolveCount(session) + creatorScrambles.length,
        creatorEvents,
        opponentEvents,
        creatorScrambles,
        opponentScrambles,
      };

      const nextSession = applySharedExtensionsToSession(
        {
          ...session,
          batchSize: size,
        },
        [{ text: `[sharedExtend]${JSON.stringify(payload)}`, timestamp: new Date().toISOString() }]
      );

      setSharedSession((prev) =>
        prev?.sharedID === session.sharedID ? nextSession : prev
      );

      if (isSignedIn && user?.UserID && session?.conversationID) {
        try {
          await sendMessage(
            session.conversationID,
            user.UserID,
            `[sharedExtend]${JSON.stringify(payload)}`
          );
        } catch (err) {
          console.warn("Failed to broadcast shared extension:", err);
        }
      }

      return nextSession;
    },
    [user?.UserID, currentEvent, isSignedIn]
  );

  const restorePreviousSessionAfterShared = useCallback(() => {
    const target = sharedReturnTargetRef.current;

    setSharedSession(null);
    setSharedIndex(0);

    if (target) {
      setCurrentEvent(target.event || "333");
      setCurrentSession(target.session || "main");
      setActiveSessionObj(target.activeSessionObj || null);
    }

    sharedReturnTargetRef.current = null;
  }, []);

  const beginSharedSession = useCallback(
    (session, options = {}) => {
      if (!session) return;
      const requestedIndex = Number(options?.targetIndex);
      const resumeCurrent =
        options?.mode === "resume" &&
        sharedSession?.sharedID &&
        sharedSession.sharedID === session.sharedID;
      const nextIndex =
        Number.isFinite(requestedIndex) && requestedIndex >= 0
          ? requestedIndex
          : resumeCurrent
          ? sharedIndex
          : isHostedSharedSession(session)
          ? findHostedSharedIndex(session)
          : session?.sharedID && user?.UserID
          ? findSharedNextIndex(session, user.UserID)
          : 0;

      if (!sharedSession) {
        sharedReturnTargetRef.current = {
          event: currentEvent,
          session: currentSession,
          activeSessionObj,
        };
      }

      setSharedSession(session);
      setSharedIndex(nextIndex);
      setShowPlayerBar(true);
    },
    [sharedSession, sharedIndex, currentEvent, currentSession, activeSessionObj, user?.UserID]
  );

  const startHostedRoomSessionForEvent = useCallback(
    async (nextEvent) => {
      if (!sharedSession?.conversationID || !user?.UserID) return false;

      const normalizedEvent = normalizeSharedEventKey(nextEvent || currentEvent);
      if (!normalizedEvent) return false;

      const batchSize = Math.max(5, Number(sharedSession?.batchSize || 25) || 25);
      const creatorEvents = [];
      const opponentEvents = [];
      const creatorScrambles = [];
      const opponentScrambles = [];

      for (let i = 0; i < batchSize; i += 1) {
        const scramble = await generateScrambleForEvent(normalizedEvent);
        creatorEvents.push(normalizedEvent);
        opponentEvents.push(normalizedEvent);
        creatorScrambles.push(scramble);
        opponentScrambles.push(scramble);
      }

      const payload = {
        v: 2,
        mode: "hosted",
        type: "hosted",
        sharedID: `SHARED#${sharedSession.conversationID}#${normalizedEvent}#${Date.now()}`,
        count: creatorScrambles.length,
        batchSize,
        isHosted: true,
        saveSessionID: getSharedSaveSessionID(sharedSession),
        hostID: user.UserID,
        hostName: user?.Username || user?.Name || user.UserID,
        roomCode: sharedSession.roomCode || null,
        creatorID: user.UserID,
        creatorEvent: normalizedEvent,
        opponentEvent: normalizedEvent,
        creatorEvents,
        opponentEvents,
        creatorScrambles,
        opponentScrambles,
      };

      const text = `[sharedAoN]${JSON.stringify(payload)}`;
      const timestamp = new Date().toISOString();

      try {
        await sendMessage(sharedSession.conversationID, user.UserID, text);
      } catch (err) {
        console.warn("Failed to broadcast hosted room event switch:", err);
        return false;
      }

      const nextSession = buildHostedSharedSession(
        payload,
        {
          ...sharedSession,
          conversationID: sharedSession.conversationID,
        },
        [{ text, timestamp }]
      );

      hostedRoomPromptDismissRef.current = "";
      setSharedSession(nextSession);
      setSharedIndex(findHostedSharedIndex(nextSession));
      setShowPlayerBar(true);
      return true;
    },
    [sharedSession, user?.UserID, user?.Username, user?.Name, currentEvent]
  );

  const closeHostedRoom = useCallback(async () => {
    if (!sharedSession?.conversationID || !isHostedSharedSession(sharedSession) || !user?.UserID) {
      return false;
    }

    const payload = {
      conversationID: sharedSession.conversationID,
      roomCode: sharedSession.roomCode || null,
      closedBy: user.UserID,
      closedByName: user?.Username || user?.Name || user.UserID,
      closedAt: new Date().toISOString(),
    };

    try {
      await sendMessage(
        sharedSession.conversationID,
        user.UserID,
        `[sharedRoomClosed]${JSON.stringify(payload)}`
      );
    } catch (err) {
      console.warn("Failed to close hosted room:", err);
      return false;
    }

    hostedRoomPromptDismissRef.current = "";
    restorePreviousSessionAfterShared();
    return true;
  }, [sharedSession, user?.UserID, user?.Username, user?.Name, restorePreviousSessionAfterShared]);

  // -------------------- Live Room (broadcast) --------------------

  const stopLiveRoomPolling = useCallback(() => {
    if (liveRoomPollTimeoutRef.current) {
      clearTimeout(liveRoomPollTimeoutRef.current);
      liveRoomPollTimeoutRef.current = null;
    }
  }, []);

  const goLive = useCallback(async () => {
    if (!isSignedIn || !user?.UserID || liveRoomBusy) return false;
    setLiveRoomBusy(true);
    setLiveRoomError("");
    try {
      const meta = await openRoom({
        hostID: user.UserID,
        hostName: user?.Username || user?.Name || user.UserID,
        hostColor: user?.Color || "",
        event: currentEvent,
      });
      liveRoomHostIndexRef.current = -1;
      liveRoomPublishedScrambleRef.current = "";
      setLiveRoomHost({ roomID: meta?.RoomID || user.UserID, event: currentEvent, active: true });
      return true;
    } catch (err) {
      console.error("Failed to go live:", err);
      setLiveRoomError(err?.message || "Failed to go live.");
      return false;
    } finally {
      setLiveRoomBusy(false);
    }
  }, [isSignedIn, user, liveRoomBusy, currentEvent]);

  const stopGoingLive = useCallback(async () => {
    if (!liveRoomHost?.roomID || !user?.UserID) return;
    try {
      await closeRoom({ roomID: liveRoomHost.roomID, hostID: user.UserID });
    } catch (err) {
      console.warn("Failed to close live room:", err);
    }
    setLiveRoomHost(null);
    liveRoomHostIndexRef.current = -1;
    liveRoomPublishedScrambleRef.current = "";
  }, [liveRoomHost, user?.UserID]);

  const leaveLiveRoom = useCallback(async () => {
    const follow = liveRoomFollowRef.current;
    stopLiveRoomPolling();
    setLiveRoomFollow(null);
    setLiveRoomEventPrompt(null);
    if (follow?.roomID && user?.UserID) {
      try {
        await leaveRoom({ roomID: follow.roomID, userID: user.UserID });
      } catch (err) {
        console.warn("Failed to leave live room:", err);
      }
    }
  }, [stopLiveRoomPolling, user?.UserID]);

  const jumpLiveRoomToLatest = useCallback(() => {
    const follow = liveRoomFollowRef.current;
    if (!follow || !follow.scrambles?.length) return;

    const latestIndex = follow.scrambles.length - 1;
    const latestEntry = follow.scrambles[latestIndex];

    setLiveRoomFollow((prev) =>
      prev && prev.roomID === follow.roomID
        ? { ...prev, localIndex: latestIndex, event: latestEntry?.event || prev.event }
        : prev
    );

    if (latestEntry?.event) setCurrentEvent(latestEntry.event);

    // Skipping ahead resolves any pending "host switched events" prompt.
    setLiveRoomEventPrompt(null);
  }, []);

  const joinLiveRoom = useCallback(
    async (hostID) => {
      const id = String(hostID || "").trim();
      if (!id || !user?.UserID || liveRoomBusy) return false;
      setLiveRoomBusy(true);
      setLiveRoomError("");
      try {
        const { item, scrambles: initialScrambles, leaderboard, memberCount } = await joinRoom({
          roomID: id,
          userID: user.UserID,
          name: user?.Username || user?.Name || user.UserID,
          color: user?.Color || "",
        });
        if (!item) throw new Error("That room isn't live anymore.");

        setCurrentEvent(item.Event || "333");
        setLiveRoomFollow({
          roomID: id,
          hostID: item.HostID || id,
          hostName: item.HostName || id,
          hostColor: item.HostColor || "",
          event: item.Event || "333",
          hostIndex: item.HostIndex ?? -1,
          scrambles: initialScrambles,
          leaderboard,
          memberCount,
          localIndex: 0,
          active: true,
        });
        setShowPlayerBar(true);
        navigate("/");
        return true;
      } catch (err) {
        console.error("Failed to join live room:", err);
        setLiveRoomError(err?.message || "Failed to join room.");
        return false;
      } finally {
        setLiveRoomBusy(false);
      }
    },
    [user, liveRoomBusy, navigate]
  );

  const resolveLiveRoomEventPrompt = useCallback(
    (choice) => {
      const prompt = liveRoomEventPrompt;
      if (!prompt) return;

      if (choice === "leave") {
        setLiveRoomEventPrompt(null);
        leaveLiveRoom();
        return;
      }

      if (choice === "now") {
        setCurrentEvent(prompt.newEvent);
        setLiveRoomFollow((prev) =>
          prev ? { ...prev, event: prompt.newEvent, localIndex: prompt.changeIndex } : prev
        );
        setLiveRoomEventPrompt(null);
        return;
      }

      // "finish" — keep solving the current (old-event) scramble; the jump
      // to the new event is applied automatically once that solve is saved.
      setLiveRoomEventPrompt((prev) => (prev ? { ...prev, applyOnNextSolve: true } : prev));
    },
    [liveRoomEventPrompt, leaveLiveRoom]
  );

  // Host: whenever the free-solve queue's next scramble changes while live,
  // publish it to the room feed (this is literally their real session).
  useEffect(() => {
    if (!liveRoomHost?.active || !isSignedIn || !user?.UserID) return;
    if (isRelayActive || sharedSession || liveRoomFollow) return;

    const scramble = String(scrambles[currentEvent]?.[0] || "").trim();
    if (!scramble || scramble === liveRoomPublishedScrambleRef.current) return;

    liveRoomPublishedScrambleRef.current = scramble;
    liveRoomHostIndexRef.current += 1;
    const index = liveRoomHostIndexRef.current;

    publishRoomScramble({
      roomID: liveRoomHost.roomID,
      hostID: user.UserID,
      index,
      event: currentEvent,
      scramble,
    }).catch((err) => {
      console.warn("Failed to publish live room scramble:", err);
    });
  }, [liveRoomHost, isSignedIn, user?.UserID, isRelayActive, sharedSession, liveRoomFollow, scrambles, currentEvent]);

  // Spectator: new scrambles arrive over the notification stream as the host
  // publishes them; a poll backs that up and refreshes the leaderboard. The
  // server sets the poll interval, slower for big rooms, so a few thousand
  // spectators stay within what one API process serves.
  useEffect(() => {
    if (!liveRoomFollow?.active || !user?.UserID) {
      stopLiveRoomPolling();
      return;
    }

    let cancelled = false;
    let pollAfterMs = 2500;
    const roomID = liveRoomFollow.roomID;

    const applyNewScrambles = (follow, newScrambles, hostIndex) => {
      if (!newScrambles.length) {
        if (hostIndex != null) {
          setLiveRoomFollow((prev) =>
            prev && prev.roomID === follow.roomID ? { ...prev, hostIndex } : prev
          );
        }
        return;
      }
      const priorEvent = follow.scrambles.length
        ? follow.scrambles[follow.scrambles.length - 1].event
        : follow.event;
      const eventSwitch = newScrambles.find((s) => s.event !== priorEvent);

      setLiveRoomFollow((prev) => {
        if (!prev || prev.roomID !== follow.roomID) return prev;
        // The push and the poll can deliver the same scramble; keep the
        // list contiguous by index.
        const fresh = newScrambles.filter((s) => s.index >= prev.scrambles.length);
        if (!fresh.length) return hostIndex != null ? { ...prev, hostIndex } : prev;
        return {
          ...prev,
          scrambles: [...prev.scrambles, ...fresh],
          hostIndex: hostIndex != null ? hostIndex : prev.hostIndex,
        };
      });

      if (eventSwitch && eventSwitch.index > follow.localIndex) {
        setLiveRoomEventPrompt({
          previousEvent: priorEvent,
          newEvent: eventSwitch.event,
          changeIndex: eventSwitch.index,
          applyOnNextSolve: false,
        });
      }
    };

    const schedule = (ms) => {
      if (cancelled) return;
      stopLiveRoomPolling();
      liveRoomPollTimeoutRef.current = setTimeout(tick, ms);
    };

    const tick = async () => {
      const follow = liveRoomFollowRef.current;
      if (!follow || cancelled) return;

      try {
        const {
          item,
          scrambles: newScrambles,
          leaderboard,
          memberCount,
          pollAfterMs: serverPollMs,
        } = await getRoomState(follow.roomID, follow.scrambles.length);
        if (cancelled) return;
        if (serverPollMs) pollAfterMs = serverPollMs;

        if (!item || item.Active !== true) {
          setLiveRoomFollow(null);
          setLiveRoomEventPrompt(null);
          return;
        }

        applyNewScrambles(follow, newScrambles, item.HostIndex);

        setLiveRoomFollow((prev) =>
          prev && prev.roomID === follow.roomID ? { ...prev, leaderboard, memberCount } : prev
        );
      } catch (err) {
        console.warn("Live room poll failed:", err);
      } finally {
        schedule(pollAfterMs);
      }
    };

    const source = createSocialEventSource(user.UserID, {
      onEvent: (payload) => {
        if (cancelled || payload?.type !== "room.scramble" || payload.roomID !== roomID) return;
        const follow = liveRoomFollowRef.current;
        if (!follow || follow.roomID !== roomID) return;
        const index = Number(payload.index);
        if (!Number.isFinite(index)) return;
        if (index > follow.scrambles.length) {
          // Missed one (reconnect); let the poll fill the gap, spread out so
          // a whole room doesn't ask at once.
          schedule(Math.random() * 1500);
          return;
        }
        applyNewScrambles(
          follow,
          [{ index, event: String(payload.event || follow.event || "333"), scramble: String(payload.scramble || "") }],
          index
        );
      },
    });

    tick();
    return () => {
      cancelled = true;
      stopLiveRoomPolling();
      if (source) source.close();
    };
  }, [liveRoomFollow?.active, liveRoomFollow?.roomID, user?.UserID, stopLiveRoomPolling]);

  // Host: light poll for a spectator count on the pill (no need to be instant).
  useEffect(() => {
    if (!liveRoomHost?.active) {
      setLiveRoomSpectatorCount(0);
      return;
    }

    let cancelled = false;
    const tick = async () => {
      try {
        const rows = await getRoomLeaderboard(liveRoomHost.roomID);
        if (!cancelled) setLiveRoomSpectatorCount(Math.max(0, rows.length - 1));
      } catch (err) {
        // non-fatal, just skip this tick
      }
    };
    tick();
    const interval = setInterval(tick, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [liveRoomHost?.active, liveRoomHost?.roomID]);

  const advanceLiveRoomFollowAfterSolve = useCallback(
    (newTime) => {
      const follow = liveRoomFollowRef.current;
      if (!follow) return;
      const solvedIndex = follow.localIndex;
      const prompt = liveRoomEventPrompt;
      const jumpToChange = prompt?.applyOnNextSolve ? prompt.changeIndex : null;

      setLiveRoomFollow((prev) => {
        if (!prev || prev.roomID !== follow.roomID) return prev;
        return {
          ...prev,
          localIndex: jumpToChange !== null ? jumpToChange : solvedIndex + 1,
          event: jumpToChange !== null ? prompt.newEvent : prev.event,
        };
      });

      if (jumpToChange !== null) {
        setCurrentEvent(prompt.newEvent);
        setLiveRoomEventPrompt(null);
      }

      reportRoomSolve({
        roomID: follow.roomID,
        userID: user?.UserID,
        index: solvedIndex,
        time: newTime,
      }).catch((err) => console.warn("Failed to report live room solve:", err));
    },
    [user?.UserID, liveRoomEventPrompt]
  );

  const goForwardScramble = useCallback(async () => {
    const isRelay = activeSessionObj?.SessionType === "RELAY";

    if (isRelay) {
      await resetRelaySet();
      return;
    }

    if (sharedSession) {
      const total = getSharedSolveCount(sharedSession);
      setSharedIndex((i) => Math.min(i + 1, Math.max(total - 1, 0)));
    } else {
      await skipToNextScramble();
    }
  }, [
    activeSessionObj,
    resetRelaySet,
    sharedSession,
    skipToNextScramble,
  ]);

  const goBackwardScramble = useCallback(async () => {
    const isRelay = activeSessionObj?.SessionType === "RELAY";

    if (isRelay) {
      await resetRelaySet();
      return;
    }

    if (sharedSession) {
      setSharedIndex((i) => Math.max(i - 1, 0));
    } else {
      const { queue } = await prependScramble(currentEvent);

      setScrambles((prev) => ({
        ...(prev || {}),
        [currentEvent]: queue,
      }));
    }
  }, [currentEvent, activeSessionObj, resetRelaySet, sharedSession]);

  const mergeSharedSession = (session) => {
    console.log("Merging shared session:", session);
  };

  const refreshActiveSharedSession = useCallback(async () => {
    const activeSharedSession = sharedSessionRef.current;
    if (!activeSharedSession?.conversationID || !activeSharedSession?.sharedID || !user?.UserID) {
      return;
    }

    try {
      const messages = await getMessages(activeSharedSession.conversationID, user.UserID, 100);
      const latestHostedEntry = getLatestHostedSharedMessage(messages);
      const latestClosedEntry = getLatestHostedRoomClosedMessage(messages);

      if (isHostedSharedSession(activeSharedSession) && latestClosedEntry?.payload) {
        const closedConversationID = String(
          latestClosedEntry.payload?.conversationID || ""
        ).trim();
        const currentConversationID = String(activeSharedSession.conversationID || "").trim();
        const closedTs = new Date(
          latestClosedEntry?.msg?.timestamp || latestClosedEntry?.msg?.createdAt || 0
        ).getTime();
        const hostedTs = new Date(
          latestHostedEntry?.msg?.timestamp || latestHostedEntry?.msg?.createdAt || 0
        ).getTime();

        if (
          closedConversationID &&
          currentConversationID &&
          closedConversationID === currentConversationID &&
          closedTs >= hostedTs
        ) {
          const closedBy = String(
            latestClosedEntry.payload?.closedByName ||
              latestClosedEntry.payload?.closedBy ||
              "The host"
          ).trim();
          const isHost =
            String(activeSharedSession.hostID || activeSharedSession.creatorID || "").trim() ===
            String(user.UserID || "").trim();

          if (!isHost) {
            window.alert(`${closedBy} closed this room.`);
          }

          hostedRoomPromptDismissRef.current = "";
          restorePreviousSessionAfterShared();
          return;
        }
      }

      if (isHostedSharedSession(activeSharedSession) && latestHostedEntry?.payload?.sharedID) {
        const nextHostedID = String(latestHostedEntry.payload.sharedID || "").trim();
        const currentHostedID = String(activeSharedSession.sharedID || "").trim();
        const isHost =
          String(activeSharedSession.hostID || activeSharedSession.creatorID || "").trim() ===
          String(user.UserID || "").trim();

        if (nextHostedID && nextHostedID !== currentHostedID) {
          if (!isHost) {
            if (hostedRoomPromptDismissRef.current !== nextHostedID) {
              const nextHostedEvent =
                latestHostedEntry.payload?.creatorEvent ||
                latestHostedEntry.payload?.event ||
                activeSharedSession?.event ||
                "333";
              const shouldFollow = window.confirm(
                `The host switched this room to ${sharedEventLabel(
                  nextHostedEvent
                )}. Follow the new scramble feed?`
              );

              if (!shouldFollow) {
                hostedRoomPromptDismissRef.current = nextHostedID;
              } else {
                const nextHostedSession = buildHostedSharedSession(
                  latestHostedEntry.payload,
                  activeSharedSession,
                  messages
                );
                hostedRoomPromptDismissRef.current = "";
                setSharedSession(nextHostedSession);
                setSharedIndex(findHostedSharedIndex(nextHostedSession));
                setShowPlayerBar(true);
              }
            }
          } else {
            const nextHostedSession = buildHostedSharedSession(
              latestHostedEntry.payload,
              activeSharedSession,
              messages
            );
            setSharedSession(nextHostedSession);
            setSharedIndex(findHostedSharedIndex(nextHostedSession));
          }
        }
      }

      const incomingRoundResults = buildRoundResultsFromMessages(
        messages,
        activeSharedSession.sharedID
      );

      setSharedSession((prev) => {
        if (!prev || prev.sharedID !== activeSharedSession.sharedID) return prev;
        const extended = applySharedExtensionsToSession(
          {
            ...prev,
            roundResults: mergeRoundResults(prev.roundResults, incomingRoundResults),
          },
          messages
        );
        return {
          ...prev,
          ...extended,
          roundResults: mergeRoundResults(prev.roundResults, incomingRoundResults),
        };
      });
    } catch (err) {
      console.warn("Failed to refresh active shared session:", err);
    }
  }, [user?.UserID, restorePreviousSessionAfterShared]);

  useEffect(() => {
    if (!sharedSession?.conversationID || !sharedSession?.sharedID) return;
    if (!user?.UserID) return;

    refreshActiveSharedSession();

    const id = setInterval(() => {
      refreshActiveSharedSession();
    }, 10000);

    return () => clearInterval(id);
  }, [
    sharedSession?.conversationID,
    sharedSession?.sharedID,
    user?.UserID,
    refreshActiveSharedSession,
  ]);

  const clearPractice = () => {
    setPracticeSolves([]);
  };

  const queueDeleteUndoToast = useCallback(() => {
    setShowDeleteUndoToast(true);

    if (deleteUndoToastTimeoutRef.current) {
      clearTimeout(deleteUndoToastTimeoutRef.current);
    }

    deleteUndoToastTimeoutRef.current = setTimeout(() => {
      setShowDeleteUndoToast(false);
    }, 8000);
  }, []);

  const showMethodPrompt = useCallback((prompt) => {
    if (methodPromptTimeoutRef.current) clearTimeout(methodPromptTimeoutRef.current);
    methodPromptTimeoutRef.current = null;
    setMethodPrompt(prompt || null);
    if (prompt) {
      methodPromptTimeoutRef.current = setTimeout(() => setMethodPrompt(null), 15000);
    }
  }, []);

  const queuePostSolveTagToast = useCallback((label) => {
    const message = String(label || "").trim();
    if (!message) return;

    setPostSolveTagToast(message);

    if (postSolveTagToastTimeoutRef.current) {
      clearTimeout(postSolveTagToastTimeoutRef.current);
    }

    postSolveTagToastTimeoutRef.current = setTimeout(() => {
      setPostSolveTagToast("");
    }, 2200);
  }, []);

  const deletePracticeTime = (index, options = {}) => {
    const requireConfirm = options?.requireConfirm === true;

    setPracticeSolves((prev) => {
      const targetSolve = prev?.[index];
      if (!targetSolve) return prev;

      if (
        requireConfirm &&
        !window.confirm("Delete this solve? You can undo it right after.")
      ) {
        return prev;
      }

      setDeleteUndoState({
        source: "practice",
        index,
        solve: targetSolve,
      });
      queueDeleteUndoToast();

      return prev.filter((_, i) => i !== index);
    });
  };

  const startPractice = () => {
    restorePreviousSessionAfterShared();

    setActiveSessionObj(null);
    setRelayLegIndex(0);
    setRelayLegTimes([]);
    setRelayScrambles([]);
    setRelayLegs([]);

    setPracticeSaveTargetSession(currentSession || "main");
    setPracticeMode(true);
    clearPractice();
  };

  const requestEndPractice = () => {
    if ((practiceSolves || []).length > 0) {
      setShowPracticeExit(true);
    } else {
      setPracticeMode(false);
      clearPractice();
    }
  };

  const discardPractice = () => {
    setShowPracticeExit(false);
    setPracticeMode(false);
    clearPractice();
  };

  // Saves the given practice solves (all of them when none are given), then
  // leaves practice mode - any practice solves not in the list are discarded.
  const savePracticeToSession = async (chosenSolves) => {
    if (!isSignedIn || !user?.UserID) {
      discardPractice();
      return;
    }

    const targetSessionID = practiceSaveTargetSession || currentSession || "main";
    const ev = String(currentEvent || "").toUpperCase();

    const solvesToSave = Array.isArray(chosenSolves)
      ? [...chosenSolves]
      : [...(practiceSolves || [])];

    try {
      const savedSolves = await runDb("Saving practice solves", async () => {
        const out = [];

        for (const s of solvesToSave) {
          const res = await addSolveToDB(user.UserID, {
            event: ev,
            sessionID: targetSessionID,
            rawTimeMs: s.rawTimeMs ?? s.time,
            penalty: s.penalty ?? null,
            scramble: s.scramble ?? "",
            note: s.note ?? "",
            createdAt: s.createdAt ?? new Date().toISOString(),
            tags: s.tags ?? {},
          });

          if (res?.item) out.push(normalizeSolve(res.item));
        }

        return out;
      });

      setSessions((prev) => ({
        ...prev,
        [ev]: [...(prev[ev] || []), ...(savedSolves || [])],
      }));
      adjustSessionSolveCount(ev, targetSessionID, savedSolves.length, sessions[ev]?.length || 0);
      setStatsMutationTick((t) => t + 1);

      setShowPracticeExit(false);
      setPracticeMode(false);
      clearPractice();
    } catch (err) {
      console.error("Failed saving practice solves:", err);
    }
  };

  const handleSignUp = async (
    username,
    password,
    { acceptTerms = false, email = "", name = "" } = {}
  ) => {
    try {
      let signup;
      try {
        signup = await authSignUp(username, password, { acceptTerms, email });
      } catch (error) {
        alert(error?.message || "Could not create the account.");
        return;
      }

      const defaultProfileScramble = await generateScrambleForEvent("333");

      // A legacy profile claimed with a new password already has its data.
      if (!signup?.profileExists) await runDb("Creating account", async () => {
        await createUser({
          userID: username,
          name: String(name || "").trim() || username,
          username: username,
          color: "#0E171D",
          profileEvent: "333",
          profileScramble: defaultProfileScramble,
          chosenStats: [],
          headerStats: [],
          wcaid: null,
          cubeCollection: [],
          settings: {
            timeZone: getBrowserTimeZone(),
          },
          tagConfig: DEFAULT_TAG_CONFIG,
          tagCatalog: { Global: {}, ByEvent: {} },
          Friends: [],
        });

        const createSessionPromises = DEFAULT_EVENTS.map((event) =>
          createSession(
            username,
            event,
            "main",
            "Main",
            getRelaySessionOptions(event)
          )
        );
        await Promise.all(createSessionPromises);
      });

      alert(
        signup?.email
          ? `Account created! We sent a confirmation link to ${signup.email}.`
          : "Account created!"
      );

      const profile = await getUser(username);
      const userID = profile?.PK?.split("#")[1] || username;

      skipNextSettingsAutosaveRef.current = true;
      setAllSettings(
        profile?.Settings && typeof profile.Settings === "object"
          ? profile.Settings
          : {}
      );
      lastSavedSettingsJsonRef.current = JSON.stringify(
        profile?.Settings && typeof profile.Settings === "object"
          ? profile.Settings
          : {}
      );

      setTagConfig(normalizeTagConfig(profile?.TagConfig));

      setUser({
        ...profile,
        UserID: userID,
      });
      setIsSignedIn(true);
      setShowSignInPopup(false);
      setShowPostSignUpProfileSetup(true);

      const restoredNavPrefs = readNavPrefs(userID, profile?.Settings || {});
      setNavPrefs(restoredNavPrefs);
      const restoredEvent = restoredNavPrefs.lastEvent || "333";
      setCurrentEvent(restoredEvent);
      setCurrentSession(restoredNavPrefs.lastSessionByEvent?.[restoredEvent] || "main");
      setShowPlayerBar(
        typeof restoredNavPrefs.showPlayerBar === "boolean"
          ? restoredNavPrefs.showPlayerBar
          : true
      );

      // Same post-auth load as sign-in: the new account's sessions, then a
      // scramble on Home without needing "next solve".
      const sessionItems = await getSessions(userID);
      setSessionsList(sessionItems);
      setCustomEvents([]);
      const statsByEvent = {};
      for (const event of DEFAULT_EVENTS) statsByEvent[event] = {};
      for (const session of sessionItems) {
        const ev = (session.Event || "").toUpperCase();
        if (!statsByEvent[ev]) statsByEvent[ev] = {};
        statsByEvent[ev][session.SessionID || "main"] = session.Stats || null;
      }
      setSessionStats(statsByEvent);

      syncScrambleQueue(restoredEvent, 10).catch((err) => {
        console.error(`Failed to warm scramble queue for ${restoredEvent}:`, err);
      });
    } catch (error) {
      console.error("Error signing up:", error);
      alert("An error occurred during sign-up.");
    }
  };

  const handleSignIn = async (username, password) => {
    try {
      try {
        await authSignIn(username, password);
      } catch (error) {
        return alert(error?.message || "Invalid credentials!");
      }
      return applySignedInProfile(username);
    } catch (error) {
      console.error("Sign-in error:", error);
    }
  };

  // Loads everything the app needs after the server has accepted a token:
  // used by sign-in and by the reload restore below.
  const applySignedInProfile = async (username) => {
    try {
      const profile = await getUser(username);
      if (!profile) return alert("Invalid credentials!");

      const userID = profile.PK?.split("#")[1] || username;

      const userWithData = {
        ...profile,
        UserID: userID,
        Posts: Array.isArray(profile?.Posts) ? profile.Posts : [],
        Friends: profile.Friends || [],
      };

      skipNextSettingsAutosaveRef.current = true;
      setAllSettings(
        profile?.Settings && typeof profile.Settings === "object"
          ? profile.Settings
          : {}
      );
      lastSavedSettingsJsonRef.current = JSON.stringify(
        profile?.Settings && typeof profile.Settings === "object"
          ? profile.Settings
          : {}
      );

      setTagConfig(normalizeTagConfig(profile?.TagConfig));

      setUser(userWithData);
      setIsSignedIn(true);
      setShowSignInPopup(false);

      let sessionItems = await getSessions(userID);

      setSessionsList(sessionItems);
      setCustomEvents([]);

      const restoredNavPrefs = readNavPrefs(userID, profile?.Settings || {});
      setNavPrefs(restoredNavPrefs);
      const restoredEvent = restoredNavPrefs.lastEvent || "333";
      const restoredSession =
        restoredNavPrefs.lastSessionByEvent?.[restoredEvent] || "main";

      setCurrentEvent(restoredEvent);
      setCurrentSession(restoredSession);
      setShowPlayerBar(
        typeof restoredNavPrefs.showPlayerBar === "boolean"
          ? restoredNavPrefs.showPlayerBar
          : true
      );

      const missingEvents = DEFAULT_EVENTS.filter(
        (event) =>
          !sessionItems.find((s) => s.Event === event && s.SessionID === "main")
      );

      const relayEventsNeedingRepair = DEFAULT_EVENTS.filter((event) => {
        const relayOpts = getRelaySessionOptions(event);
        if (relayOpts.sessionType !== "RELAY") return false;

        const session = sessionItems.find((s) => s.Event === event && s.SessionID === "main");
        if (!session) return true;

        const currentLegs = Array.isArray(session.RelayLegs) ? session.RelayLegs : [];
        return session.SessionType !== "RELAY" || currentLegs.join("|") !== relayOpts.relayLegs.join("|");
      });

      if (missingEvents.length > 0 || relayEventsNeedingRepair.length > 0) {
        await runDb("Creating sessions", async () => {
          const targetEvents = Array.from(new Set([...missingEvents, ...relayEventsNeedingRepair]));
          const createMissing = targetEvents.map((event) =>
            createSession(
              userID,
              event,
              "main",
              "Main",
              getRelaySessionOptions(event)
            )
          );
          await Promise.all(createMissing);
        });

        sessionItems = await getSessions(userID);
        setSessionsList(sessionItems);
      }

      const statsByEvent = {};
      for (const event of DEFAULT_EVENTS) {
        statsByEvent[event] = {};
      }

      for (const session of sessionItems) {
        const ev = (session.Event || "").toUpperCase();
        const sid = session.SessionID || "main";

        if (!statsByEvent[ev]) statsByEvent[ev] = {};
        statsByEvent[ev][sid] = session.Stats || null;
      }

      setSessionStats(statsByEvent);

      syncScrambleQueue(restoredEvent, 10).catch((err) => {
        console.error(
          `Failed to warm scramble queue for restored event ${restoredEvent}:`,
          err
        );
      });
    } catch (error) {
      console.error("Sign-in error:", error);
    }
  };

  const handleCompletePostSignUpProfileSetup = async (draft) => {
    if (!user?.UserID) return;

    const updates = {
      Name: String(draft?.name || "").trim() || user.UserID,
      Color: String(draft?.color || "#0E171D").trim() || "#0E171D",
      ProfileEvent: String(draft?.profileEvent || "333").trim().toUpperCase() || "333",
      ProfileScramble: String(draft?.profileScramble || "").trim(),
    };

    const fresh = await runDb("Saving profile setup", () => updateUser(user.UserID, updates));
    setUser((prev) => ({ ...(prev || {}), ...fresh }));
    setShowPostSignUpProfileSetup(false);
  };

  const handleClosePostSignUpProfileSetup = () => {
    setShowPostSignUpProfileSetup(false);
  };

  const addSolve = async (newTime, smartMeta = null, options = {}) => {
    if (Number(newTime) > 0 && Number(newTime) < 300 && options?.skipTinySolveConfirm !== true) {
      const keepTinySolve = window.confirm(
        "That solve is under 0.30 seconds. Keep it?"
      );
      if (!keepTinySolve) return false;
    }

    const hasManualScramble = Object.prototype.hasOwnProperty.call(
      options || {},
      "scrambleOverride"
    );
    const manualTimerInput = String(options?.timerInputOverride || "").trim();
    const manualScramble = hasManualScramble
      ? String(options?.scrambleOverride || "").trim()
      : null;

    const createPendingSolve = ({
      createdAt,
      time,
      scramble,
      event,
      sessionID = currentSession || "main",
      tags,
      note = "",
      penalty = null,
    }) => ({
      solveRef: `PENDING#${createdAt}#${Math.random().toString(36).slice(2, 8)}`,
      createdAt,
      datetime: createdAt,
      sessionID,
      time,
      rawTimeMs: time,
      finalTimeMs: time,
      isDNF: penalty === "DNF",
      scramble,
      event,
      penalty,
      note,
      tags,
    });

    const appendPendingSolve = (ev, pendingSolve) => {
      setSessions((prev) => {
        const arr = Array.isArray(prev?.[ev]) ? prev[ev] : [];
        const hasExplicitIndices = arr.every((solve) =>
          Number.isFinite(Number(solve?.fullIndex))
        );
        const nextSolve =
          hasExplicitIndices && arr.length
            ? { ...pendingSolve, fullIndex: Number(arr[arr.length - 1]?.fullIndex) + 1 }
            : pendingSolve;

        return {
          ...prev,
          [ev]: [...arr, nextSolve],
        };
      });
      adjustSessionSolveCount(ev, currentSession, 1, sessions[ev]?.length || 0);
    };

    const takePendingSolveEdits = (pendingRef) => {
      const edits = pendingSolveEditsRef.current.get(pendingRef) || null;
      pendingSolveEditsRef.current.delete(pendingRef);
      return edits;
    };

    const replacePendingSolve = (ev, pendingSolve, savedSolve) => {
      const pendingRef = pendingSolve?.solveRef;
      const savedRef = savedSolve?.solveRef || null;
      const edits = takePendingSolveEdits(pendingRef);
      if (pendingRef && savedRef) resolvedPendingRefsRef.current.set(pendingRef, savedRef);

      // Deleted while it was saving: keep it out of the list and delete the
      // copy the server just created.
      if (edits?.deleted) {
        if (savedRef) {
          deletedSolveRefsRef.current.add(savedRef);
          deletedPendingSolveRefsRef.current.add(pendingRef);
          deleteSolve(user.UserID, savedRef, {
            event: ev,
            sessionID: String(savedSolve?.sessionID || pendingSolve?.sessionID || "main"),
          })
            .then(() => setStatsMutationTick((t) => t + 1))
            .catch((err) => console.error("Failed to delete solve removed while saving:", err));
        }
        return;
      }

      const hasPenaltyEdit = !!edits && "penalty" in edits;
      const tagUpdates =
        edits?.tagUpdates && Object.keys(edits.tagUpdates).length ? edits.tagUpdates : null;
      const penaltyPatch = (solve) =>
        hasPenaltyEdit ? withPenaltyFields(solve, edits.penalty, solve?.rawTimeMs) : solve;
      const tagPatch = (solve) =>
        tagUpdates && solve ? { ...solve, tags: { ...(solve.tags || {}), ...tagUpdates } } : solve;
      const savedWithEdits = savedSolve ? tagPatch(penaltyPatch(savedSolve)) : savedSolve;

      setSessions((prev) => ({
        ...prev,
        [ev]: mergeSolveIntoListByIdentity(
          (prev?.[ev] || []).map((solve) =>
            solve?.solveRef === pendingRef
              ? tagPatch(penaltyPatch({ ...solve, ...pendingSolve }))
              : solve
          ),
          savedWithEdits,
          true
        ),
      }));

      const savedPenalty =
        String(savedSolve?.penalty ?? "").trim().toUpperCase() || null;
      if (hasPenaltyEdit && savedRef && savedPenalty !== (edits.penalty || null)) {
        persistSolvePenalty(ev, savedRef, savedWithEdits.rawTimeMs, edits.penalty || null);
      }
      // Quick-tag keybinds pressed while the create was in flight.
      if (tagUpdates && savedRef) {
        schedulePostSolveTagSave(ev, savedRef, savedWithEdits.tags || {});
      }
    };

    const removePendingSolve = (ev, pendingRef) => {
      const edits = takePendingSolveEdits(pendingRef);
      if (edits?.deleted) return; // already removed (and counted) by deleteTime
      setSessions((prev) => ({
        ...prev,
        [ev]: (prev[ev] || []).filter((s) => s.solveRef !== pendingRef),
      }));
      adjustSessionSolveCount(ev, currentSession, -1, sessions[ev]?.length || 0);
    };

    // Whether a failed solve save should be queued offline and retried
    // later, rather than treated as a hard rejection of the data. We'd
    // rather over-queue than lose a solve: a raw fetch failure (definitely
    // offline) always qualifies, and so does anything else EXCEPT a 400 -
    // the one status our own /api/solve route only ever sends back for a
    // genuinely malformed payload (missing userID/event, bad time), which
    // retrying unchanged would never fix. Everything else (500s, the
    // upstream-unreachable 503, or an unrecognized failure shape we can't
    // positively identify) is treated as "can't save right now" so we never
    // silently drop a solve because a server error didn't look exactly the
    // way we expected.
    const isRetryableSaveError = (err) => {
      if (err?.isNetworkError) return true;
      const status = Number(err?.status);
      return !Number.isFinite(status) || status !== 400;
    };

    // Called when a solve save fails in a way we're treating as "can't
    // reach the database right now" rather than a real rejection. The
    // optimistic entry stays right where it is in the live session list -
    // so it's still visible where you solved it - but gets flagged as
    // offline-pending and mirrored into the local offline queue, which is
    // what the Profile sync flow reads from. The DB-status logo is pushed
    // back to its normal success flash instead of the red error flash
    // `runDb` already queued, since the solve itself is safe.
    const queueSolveOffline = (ev, sessionID, pendingSolve, saveArgs) => {
      const edits = takePendingSolveEdits(pendingSolve?.solveRef);
      if (edits?.deleted) return;
      const queuedPenalty =
        edits && "penalty" in edits ? edits.penalty || null : saveArgs.penalty ?? null;

      let localId = null;
      try {
        const queued = addOfflineSolve(user.UserID, {
          event: ev,
          sessionID,
          sessionName: activeSessionObj?.SessionName || null,
          rawTimeMs: saveArgs.rawTimeMs,
          penalty: queuedPenalty,
          scramble: saveArgs.scramble ?? "",
          note: saveArgs.note ?? "",
          createdAt: saveArgs.createdAt,
          tags: { ...(saveArgs.tags ?? {}), ...(edits?.tagUpdates || {}) },
        });
        localId = queued?.localId || null;
      } catch (queueErr) {
        console.error("Failed to queue solve offline:", queueErr);
      }

      setSessions((prev) => ({
        ...prev,
        [ev]: (prev[ev] || []).map((s) =>
          s.solveRef === pendingSolve.solveRef
            ? {
                ...s,
                offlinePending: true,
                offlineLocalId: localId,
                tags: { ...(s.tags || {}), OfflinePending: true },
              }
            : s
        ),
      }));

      if (dbErrorTimeoutRef.current) clearTimeout(dbErrorTimeoutRef.current);
      if (dbSuccessTimeoutRef.current) clearTimeout(dbSuccessTimeoutRef.current);
      setDbPhase("success", "Saved offline");
      dbSuccessTimeoutRef.current = setTimeout(() => {
        setDbPhase("idle", "");
      }, 1250);
    };

    if (practiceMode) {
      const practiceEvent = currentEventRef.current;
      const shownScramble = String(displayedScrambleRef.current || "").trim();
      const scramble = hasManualScramble
        ? manualScramble
        : shownScramble || (await getNextScramble(practiceEvent));
      const timestamp = new Date().toISOString();

      if (!hasManualScramble && shownScramble) {
        getNextScramble(practiceEvent).catch((err) => {
          console.error(`Failed to advance scramble queue for ${practiceEvent}:`, err);
        });
      }

      const newSolve = {
        solveRef: `LOCAL#${timestamp}`,
        createdAt: timestamp,
        datetime: timestamp,
        sessionID: currentSession,
        time: newTime,
        rawTimeMs: newTime,
        finalTimeMs: newTime,
        isDNF: false,
        scramble,
        event: currentEvent,
        penalty: null,
        note: "",
        tags: buildTagPayload({ Practice: true }),
      };

      rememberLatestCreatedSolve(currentEvent, newSolve.solveRef);
      setPracticeSolves((prev) => [...(prev || []), newSolve]);
      return true;
    }

    const isRelay =
      activeSessionObj?.SessionType === "RELAY" &&
      Array.isArray(relayLegs) &&
      relayLegs.length > 0;

    if (isRelay) {
      const timestamp = new Date().toISOString();

      const relayTags = buildTagPayload({
        IsRelay: true,
        RelayLegs: relayLegs,
        RelayScrambles: relayScrambles,
      });

      if ((settings?.relayMode || "total") === "legs") {
        const legIdx = relayLegIndex;
        const nextLegTimes = [...relayLegTimes, newTime];
        setRelayLegTimes(nextLegTimes);

        const isLastLeg = legIdx >= relayLegs.length - 1;

        if (!isLastLeg) {
          setRelayLegIndex(legIdx + 1);
          return true;
        }

        const totalMs = nextLegTimes.reduce((a, b) => a + b, 0);

        const fullRelayTags = buildTagPayload({
          ...relayTags,
          RelayLegTimes: nextLegTimes,
        });

        if (isSignedIn && user) {
          const pendingSolve = createPendingSolve({
            createdAt: timestamp,
            time: totalMs,
            scramble: "Relay",
            event: currentEvent,
            tags: fullRelayTags,
          });
          rememberLatestCreatedSolve(currentEvent, pendingSolve.solveRef);
          appendPendingSolve(currentEvent, pendingSolve);

          try {
            const res = await runDb("Saving solve", () =>
              addSolveToDB(user.UserID, {
                event: currentEvent,
                sessionID: currentSession,
                rawTimeMs: totalMs,
                penalty: null,
                scramble: "Relay",
                note: "",
                createdAt: timestamp,
                tags: fullRelayTags,
              })
            );

            const savedSolve = normalizeSolve(res?.item);
            rememberLatestCreatedSolve(currentEvent, savedSolve?.solveRef || pendingSolve.solveRef);
            replacePendingSolve(currentEvent, pendingSolve, savedSolve);
            if (res?.sessionStats) {
              mergeCanonicalSessionStats(currentEvent, currentSession, res.sessionStats);
            }
          } catch (err) {
            if (isRetryableSaveError(err)) {
              queueSolveOffline(currentEvent, currentSession, pendingSolve, {
                rawTimeMs: totalMs,
                penalty: null,
                scramble: "Relay",
                note: "",
                createdAt: timestamp,
                tags: fullRelayTags,
              });
              console.warn("Offline - relay solve saved locally, will sync later:", err);
              await resetRelaySet();
              return true;
            }
            removePendingSolve(currentEvent, pendingSolve.solveRef);
            console.error("Error adding relay solve:", err);
            return false;
          }
        } else {
          const localSolve = {
            solveRef: `LOCAL#${timestamp}`,
            createdAt: timestamp,
            datetime: timestamp,
            sessionID: currentSession,
            time: totalMs,
            rawTimeMs: totalMs,
            finalTimeMs: totalMs,
            isDNF: false,
            scramble: "Relay",
            event: currentEvent,
            penalty: null,
            note: "",
            tags: fullRelayTags,
          };

          rememberLatestCreatedSolve(currentEvent, localSolve.solveRef);
          setSessions((prev) => ({
            ...prev,
            [currentEvent]: [...(prev[currentEvent] || []), localSolve],
          }));
        }

        await resetRelaySet();
        return true;
      }

      const totalMs = newTime;

      if (isSignedIn && user) {
        const pendingSolve = createPendingSolve({
          createdAt: timestamp,
          time: totalMs,
          scramble: "Relay",
          event: currentEvent,
          tags: relayTags,
        });
        rememberLatestCreatedSolve(currentEvent, pendingSolve.solveRef);
        appendPendingSolve(currentEvent, pendingSolve);

        try {
          const res = await runDb("Saving solve", () =>
            addSolveToDB(user.UserID, {
              event: currentEvent,
              sessionID: currentSession,
              rawTimeMs: totalMs,
              penalty: null,
              scramble: "Relay",
              note: "",
              createdAt: timestamp,
              tags: relayTags,
            })
          );

          const savedSolve = normalizeSolve(res?.item);
          rememberLatestCreatedSolve(currentEvent, savedSolve?.solveRef || pendingSolve.solveRef);
          replacePendingSolve(currentEvent, pendingSolve, savedSolve);
          if (res?.sessionStats) {
            mergeCanonicalSessionStats(currentEvent, currentSession, res.sessionStats);
          }
        } catch (err) {
          if (isRetryableSaveError(err)) {
            queueSolveOffline(currentEvent, currentSession, pendingSolve, {
              rawTimeMs: totalMs,
              penalty: null,
              scramble: "Relay",
              note: "",
              createdAt: timestamp,
              tags: relayTags,
            });
            console.warn("Offline - relay solve saved locally, will sync later:", err);
            await resetRelaySet();
            return true;
          }
          removePendingSolve(currentEvent, pendingSolve.solveRef);
          console.error("Error adding relay solve:", err);
          return false;
        }
      } else {
        const localSolve = {
          solveRef: `LOCAL#${timestamp}`,
          createdAt: timestamp,
          datetime: timestamp,
          sessionID: currentSession,
          time: totalMs,
          rawTimeMs: totalMs,
          finalTimeMs: totalMs,
          isDNF: false,
          scramble: "Relay",
          event: currentEvent,
          penalty: null,
          note: "",
          tags: relayTags,
        };

        rememberLatestCreatedSolve(currentEvent, localSolve.solveRef);
        setSessions((prev) => ({
          ...prev,
          [currentEvent]: [...(prev[currentEvent] || []), localSolve],
        }));
      }

      await resetRelaySet();
      return true;
    }

    let scramble;
    let usedCustomLoadedScramble = false;
    let activeSharedID = null;
    let solveIndexForBroadcast = null;
    let shouldCompleteSharedSession = false;
    let sharedConversationID = null;
    let nextSharedIndex = null;
    let nextSharedSessionState = sharedSession;
    let sharedMode = sharedSession ? getSharedMode(sharedSession) : null;
    const sharedSaveSessionID = sharedSession ? getSharedSaveSessionID(sharedSession) : currentSession;
    const isSharedHost = !!(sharedSession && user?.UserID && sharedSession.creatorID === user.UserID);

    const activeSolveEvent = sharedSession
      ? normalizeSharedEventKey(
          getSharedPerspective(sharedSession, user?.UserID, currentEvent).yourEvents?.[sharedIndex] ||
            getSharedPerspective(sharedSession, user?.UserID, currentEvent).yourFallbackEvent ||
            currentEvent
        )
      : currentEvent;

    if (sharedSession) {
      const perspective = getSharedPerspective(sharedSession, user?.UserID, currentEvent);
      scramble = hasManualScramble
        ? manualScramble
        : perspective.yourScrambles?.[sharedIndex] ||
          sharedSession.scrambles?.[sharedIndex] ||
          "";
      solveIndexForBroadcast = sharedIndex;
      activeSharedID = sharedSession.sharedID;
      sharedConversationID = sharedSession.conversationID || "";

      nextSharedIndex = sharedIndex + 1;

      setScrambles((prev) => ({
        ...prev,
        [activeSolveEvent]: [...(prev[activeSolveEvent] || [])],
      }));
    } else {
      const solveEvent = currentEventRef.current;
      const shownScramble = String(displayedScrambleRef.current || "").trim();

      if (hasManualScramble) {
        scramble = manualScramble;
      } else if (shownScramble) {
        scramble = smartMeta?.scramble ? String(smartMeta.scramble).trim() : shownScramble;
        usedCustomLoadedScramble =
          !liveRoomFollow &&
          customLoadedScramblesRef.current.has(`${solveEvent}::${shownScramble}`);

        getNextScramble(solveEvent).catch((err) => {
          console.error(`Failed to advance scramble queue for ${solveEvent}:`, err);
        });
      } else {
        const consumed = await getNextScramble(solveEvent);
        scramble = smartMeta?.scramble ? String(smartMeta.scramble).trim() : consumed;
      }
    }

    const timestamp =
      smartMeta?.endedAtISO ||
      smartMeta?.startedAtISO ||
      new Date().toISOString();

    // Start state + timestamped moves: everything the solve detail needs to
    // rebuild the reconstruction (see src/smart/recon/solveRecord.js), plus
    // the per-step splits stats read (src/smart/recon/splits.js).
    const smartRecord = smartMeta?.record
      ? withSplits(smartMeta.record, currentTags?.Method || "")
      : null;
    const smartTagPayload = smartRecord ? { SmartCube: smartRecord } : {};
    showMethodPrompt(
      smartRecord?.Splits?.Tagged
        ? { detected: smartRecord.Splits.Method, tagged: smartRecord.Splits.Tagged }
        : null
    );

    const newTags = sharedSession
      ? buildTagPayload({
          Shared: true,
          IsShared: true,
          SharedID: sharedSession.sharedID,
          SharedIndex: sharedIndex,
          SharedEvent: activeSolveEvent,
          SharedMode: getSharedMode(sharedSession),
          SharedHostID:
            sharedSession.hostID || sharedSession.creatorID || null,
          SharedHostName:
            sharedSession.hostName ||
            sharedSession.creatorName ||
            sharedSession.creatorUsername ||
            sharedSession.creatorID ||
            null,
          SharedRoomCode: sharedSession.roomCode || null,
          SharedSaveSessionID: sharedSaveSessionID || "main",
          ...(manualTimerInput ? { TimerInput: manualTimerInput } : {}),
          ...smartTagPayload,
        })
      : liveRoomFollow
      ? buildTagPayload({
          LiveRoom: true,
          LiveRoomID: liveRoomFollow.roomID,
          LiveRoomIndex: liveRoomFollow.localIndex,
          LiveRoomHostID: liveRoomFollow.hostID,
          LiveRoomHostName: liveRoomFollow.hostName,
          ...(manualTimerInput ? { TimerInput: manualTimerInput } : {}),
          ...smartTagPayload,
        })
      : buildTagPayload({
          ...(manualTimerInput ? { TimerInput: manualTimerInput } : {}),
          ...(usedCustomLoadedScramble ? { SolveSource: "Custom Load" } : {}),
          ...smartTagPayload,
        });

    // The OLL / PLL cases the smart cube saw are this solve's alg tags (over
    // any session default; the post-solve tag keys can still change them).
    Object.assign(newTags, algTagsFromSplits(smartRecord?.Splits));

    if (isSignedIn && user) {
      if (activeSharedID && solveIndexForBroadcast !== null) {
        const myResult = {
          time: newTime,
          event: activeSolveEvent,
          updatedAt: timestamp,
        };
        const withMyResult = (roundResults) => ({
          ...(roundResults || {}),
          [solveIndexForBroadcast]: {
            ...((roundResults || {})[solveIndexForBroadcast] || {}),
            [user.UserID]: myResult,
          },
        });

        nextSharedSessionState = {
          ...sharedSession,
          roundResults: withMyResult(sharedSession?.roundResults),
        };

        const isPlainAverage =
          sharedMode !== "casual" &&
          sharedMode !== "hosted" &&
          !getSharedTournament(sharedSession) &&
          !(
            sharedMode === "head_to_head" &&
            !sharedSession?.participantPlans &&
            !!sharedSession?.opponentID
          );
        if (isPlainAverage) {
          // Move to the next round I still owe, not just index + 1.
          const nextOpen = findSharedNextUnsolvedIndex(
            nextSharedSessionState,
            user.UserID,
            solveIndexForBroadcast + 1
          );
          if (nextOpen !== -1) nextSharedIndex = nextOpen;
        }

        shouldCompleteSharedSession = shouldCompleteSharedSessionNow(
          nextSharedSessionState,
          nextSharedIndex,
          user.UserID
        );

        setSharedSession((prev) => {
          if (!prev || prev.sharedID !== activeSharedID) return prev;
          return {
            ...prev,
            roundResults: withMyResult(prev.roundResults),
          };
        });
      }

      const pendingSolve = createPendingSolve({
        createdAt: timestamp,
        time: newTime,
        scramble,
        event: activeSolveEvent,
        sessionID: sharedSaveSessionID,
        tags: newTags,
      });
      rememberLatestCreatedSolve(activeSolveEvent, pendingSolve.solveRef);
      appendPendingSolve(activeSolveEvent, pendingSolve);

      try {
        const res = await runDb("Saving solve", () =>
          addSolveToDB(user.UserID, {
            event: activeSolveEvent,
            sessionID: sharedSaveSessionID,
            rawTimeMs: newTime,
            penalty: null,
            scramble,
            note: "",
            createdAt: timestamp,
            tags: newTags,
          })
        );

        const savedSolve = normalizeSolve(res?.item);
        rememberLatestCreatedSolve(
          activeSolveEvent,
          savedSolve?.solveRef || pendingSolve.solveRef
        );
        replacePendingSolve(activeSolveEvent, pendingSolve, savedSolve);
        if (res?.sessionStats) {
          mergeCanonicalSessionStats(activeSolveEvent, sharedSaveSessionID, res.sessionStats);
        }
      } catch (err) {
        if (isRetryableSaveError(err)) {
          queueSolveOffline(activeSolveEvent, sharedSaveSessionID, pendingSolve, {
            rawTimeMs: newTime,
            penalty: null,
            scramble,
            note: "",
            createdAt: timestamp,
            tags: newTags,
          });
          console.warn("Offline - solve saved locally, will sync later:", err);
        } else {
          removePendingSolve(activeSolveEvent, pendingSolve.solveRef);
          console.error("Error adding solve (DB write failed):", err);
          return false;
        }
      }

      if (activeSharedID) {
        try {
          const messageText = `[sharedUpdate]${activeSharedID}|${solveIndexForBroadcast}|${newTime}|${user.UserID}`;

          const conversationID =
            sharedConversationID ||
            activeSharedID
              .replace("SHARED#", "")
              .split("#")
              .slice(0, 2)
              .sort()
              .join("#");

          await sendMessage(conversationID, user.UserID, messageText);
        } catch (err) {
          console.warn("Shared broadcast failed (solve still saved):", err);
        }
      }

      if (
        activeSharedID &&
        (sharedMode === "casual" || (sharedMode === "hosted" && isSharedHost)) &&
        nextSharedSessionState &&
        nextSharedIndex >= getSharedSolveCount(nextSharedSessionState)
      ) {
        nextSharedSessionState = await extendCasualSharedSession(nextSharedSessionState);
      }

      if (
        activeSharedID &&
        !shouldCompleteSharedSession &&
        getSharedTournament(nextSharedSessionState || sharedSession)
      ) {
        const ps = getTournamentPlayerState(
          nextSharedSessionState || sharedSession,
          user.UserID
        );
        if (ps && Number.isFinite(Number(ps.nextIndex))) {
          nextSharedIndex = Number(ps.nextIndex);
        }
      }

      if (shouldCompleteSharedSession) {
        console.log("Shared session completed");
        restorePreviousSessionAfterShared();
      } else if (activeSharedID && Number.isFinite(nextSharedIndex)) {
        const nextTotal = getSharedSolveCount(nextSharedSessionState || sharedSession);
        setSharedIndex(
          nextTotal > 0 ? Math.min(nextSharedIndex, nextTotal - 1) : Math.max(nextSharedIndex, 0)
        );
      }
    } else {
      const localSolve = {
        solveRef: `LOCAL#${timestamp}`,
        createdAt: timestamp,
        datetime: timestamp,
        sessionID: currentSession,
        time: newTime,
        rawTimeMs: newTime,
        finalTimeMs: newTime,
        isDNF: false,
        scramble,
        event: activeSolveEvent,
        penalty: null,
        note: "",
        tags: newTags,
      };

      rememberLatestCreatedSolve(activeSolveEvent, localSolve.solveRef);
      setSessions((prev) => ({
        ...prev,
        [activeSolveEvent]: [...(prev[activeSolveEvent] || []), localSolve],
      }));

      if (shouldCompleteSharedSession) {
        console.log("Shared session completed");
        restorePreviousSessionAfterShared();
      } else if (activeSharedID && Number.isFinite(nextSharedIndex)) {
        setSharedIndex(nextSharedIndex);
      }
    }

    return true;
  };

  const addSolveWithLiveRoom = async (newTime, smartMeta = null, options = {}) => {
    const wasFollowingRoom = !!liveRoomFollowRef.current;
    const ok = await addSolve(newTime, smartMeta, options);
    if (ok && wasFollowingRoom) {
      advanceLiveRoomFollowAfterSolve(newTime);
    }
    return ok;
  };

  const openManualSolveModal = () => {
    setManualSolveTime("");
    setManualSolveScramble(displayedScrambleRef.current || "");
    setManualSolveError("");
    setShowManualSolveModal(true);
  };

  const closeManualSolveModal = () => {
    if (manualSolveSaving) return;
    setShowManualSolveModal(false);
    setManualSolveError("");
  };

  const submitManualSolve = async () => {
    const parsedTime = parseManualSolveTimeToMs(manualSolveTime);
    if (!Number.isFinite(parsedTime) || parsedTime < 0) {
      setManualSolveError("Enter a valid time like 12.34 or 1:02.45.");
      return;
    }

    setManualSolveSaving(true);
    setManualSolveError("");

    try {
      await addSolve(parsedTime, null, {
        scrambleOverride: manualSolveScramble,
        timerInputOverride: "Manual",
      });
      setShowManualSolveModal(false);
      setManualSolveTime("");
      setManualSolveScramble("");
    } catch (err) {
      console.error("Failed to add manual solve:", err);
      setManualSolveError("Could not save that solve. Please try again.");
    } finally {
      setManualSolveSaving(false);
    }
  };

  // The timer only reads the scramble queue outside shared sessions, live rooms
  // and relays, so loading a custom scramble is only possible there.
  const canLoadCustomScramble = !sharedSession && !liveRoomFollow && !isRelayActive;

  const loadManualScrambleIntoTimer = () => {
    const scramble = String(manualSolveScramble || "").trim();
    if (!scramble) {
      setManualSolveError("Enter a scramble to load.");
      return;
    }
    if (!canLoadCustomScramble) {
      setManualSolveError("Custom scrambles can't be loaded during a shared session, live room or relay.");
      return;
    }

    const ev = currentEventRef.current;
    const { queue } = insertScramble(ev, scramble);
    customLoadedScramblesRef.current.add(`${ev}::${scramble}`);
    setScrambles((prev) => ({
      ...(prev || {}),
      [ev]: queue,
    }));

    setShowManualSolveModal(false);
    setManualSolveError("");
    setManualSolveTime("");
    setManualSolveScramble("");
  };

  const persistSolvePenalty = useCallback(
    async (ev, solveRef, rawTimeMs, penalty) => {
      if (!isSignedIn || !user?.UserID) return;
      try {
        const res = await runDb(
          "Updating solve",
          () => updateSolvePenalty(user.UserID, solveRef, rawTimeMs, penalty),
          { showStatus: false }
        );

        const savedSolve = res?.item ? normalizeSolve(res.item) : null;
        if (savedSolve?.solveRef) {
          setSessions((prev) => ({
            ...prev,
            [ev]: (prev[ev] || []).map((solve) =>
              solve.solveRef === solveRef
                ? {
                    ...savedSolve,
                    ...(Number.isFinite(Number(solve?.fullIndex))
                      ? { fullIndex: Number(solve.fullIndex) }
                      : {}),
                  }
                : solve
            ),
          }));
        }
        setStatsMutationTick((t) => t + 1);
      } catch (err) {
        console.error("Failed to update DynamoDB penalty:", err);
      }
    },
    [isSignedIn, user?.UserID, runDb]
  );

  const applyPenalty = useCallback(
    async (solveRefParam, penalty, updatedTime) => {
      const solveRef = resolvedPendingRefsRef.current.get(solveRefParam) || solveRefParam;

      if (practiceMode) {
        setPracticeSolves((prev) =>
          (prev || []).map((solve) => {
            if (solve.solveRef === solveRef) {
              const raw = solve.rawTimeMs ?? solve.time;
              return {
                ...solve,
                penalty,
                time: penalty === "DNF" ? Number.MAX_SAFE_INTEGER : updatedTime,
                rawTimeMs: raw,
                finalTimeMs: penalty === "DNF" ? null : updatedTime,
                isDNF: penalty === "DNF",
              };
            }
            return solve;
          })
        );
        return;
      }

      const eventSolves = sessions[eventKey] || [];

      const targetSolve = eventSolves.find((solve) => solve.solveRef === solveRef);
      if (!targetSolve) return;

      const currentPenalty = String(
        targetSolve?.penalty ?? targetSolve?.Penalty ?? ""
      ).trim().toUpperCase() || null;
      const rawTimeMs =
        Number.isFinite(Number(targetSolve?.rawTimeMs))
          ? Number(targetSolve.rawTimeMs)
          : Number.isFinite(Number(targetSolve?.finalTimeMs))
          ? Number(targetSolve.finalTimeMs)
          : Number.isFinite(Number(targetSolve?.time))
          ? Number(targetSolve.time)
          : null;
      const currentEffectiveTime =
        currentPenalty === "DNF"
          ? Number.MAX_SAFE_INTEGER
          : Number.isFinite(Number(targetSolve?.finalTimeMs))
          ? Number(targetSolve.finalTimeMs)
          : Number.isFinite(Number(targetSolve?.time))
          ? Number(targetSolve.time)
          : rawTimeMs;

      if (
        currentPenalty === (penalty || null) &&
        Number.isFinite(currentEffectiveTime) &&
        currentEffectiveTime === updatedTime
      ) {
        return;
      }

      // Functional update so we never overwrite the list with a stale snapshot
      // (that's what made in-flight saves/deletes flicker back).
      setSessions((prev) => ({
        ...prev,
        [eventKey]: (prev[eventKey] || []).map((solve) =>
          solve.solveRef === solveRef
            ? {
                ...solve,
                penalty,
                time: penalty === "DNF" ? Number.MAX_SAFE_INTEGER : updatedTime,
                rawTimeMs,
                finalTimeMs: penalty === "DNF" ? null : updatedTime,
                isDNF: penalty === "DNF",
              }
            : solve
        ),
      }));

      // Still being created - the server can't find this ref yet. Replayed
      // against the saved solve in addSolve's replacePendingSolve.
      if (isPendingSolveRef(solveRef)) {
        pendingSolveEditsRef.current.set(solveRef, {
          ...(pendingSolveEditsRef.current.get(solveRef) || {}),
          penalty: penalty || null,
        });
        return;
      }

      await persistSolvePenalty(eventKey, solveRef, rawTimeMs, penalty);
    },
    [practiceMode, sessions, eventKey, persistSolvePenalty]
  );

  const switchToEvent = useCallback(
    async (nextEvent) => {
      const normalizedEvent = String(nextEvent || "").trim().toUpperCase();
      if (!normalizedEvent) return;

      const activeHostedRoom = isHostedSharedSession(sharedSession);
      const isHostedRoomHost =
        activeHostedRoom &&
        String(sharedSession?.hostID || sharedSession?.creatorID || "").trim() ===
          String(user?.UserID || "").trim();
      const hostedRoomEvent = normalizeSharedEventKey(
        sharedSession?.creatorEvent || sharedSession?.event || currentEvent
      );

      if (
        activeHostedRoom &&
        isHostedRoomHost &&
        hostedRoomEvent &&
        hostedRoomEvent !== normalizedEvent
      ) {
        const switched = await startHostedRoomSessionForEvent(normalizedEvent);
        if (switched) {
          setCurrentEvent(normalizedEvent);
          setCurrentSession(getSharedSaveSessionID(sharedSession));
          setActiveSessionObj(null);
          setRelayLegIndex(0);
          setRelayLegTimes([]);
          setRelayScrambles([]);
          setRelayLegs([]);
          return;
        }
      }

      const savedSession =
        isSignedIn && user?.UserID
          ? navPrefs.lastSessionByEvent?.[normalizedEvent] || "main"
          : "main";

      setCurrentEvent(normalizedEvent);
      setCurrentSession(savedSession);
      sharedReturnTargetRef.current = null;
      setSharedSession(null);
      setSharedIndex(0);
      hostedRoomPromptDismissRef.current = "";
      setActiveSessionObj(null);
      setRelayLegIndex(0);
      setRelayLegTimes([]);
      setRelayScrambles([]);
      setRelayLegs([]);
    },
    [
      currentEvent,
      isSignedIn,
      navPrefs.lastSessionByEvent,
      sharedSession,
      startHostedRoomSessionForEvent,
      user?.UserID,
    ]
  );

  const deleteTime = async (eventKeyParam, solveOrIndex, options = {}) => {
    if (practiceMode) {
      let practiceIndex = -1;

      if (typeof solveOrIndex === "number") {
        practiceIndex = solveOrIndex;
      } else if (typeof solveOrIndex === "string") {
        practiceIndex = (practiceSolves || []).findIndex(
          (solve) => solve?.solveRef === solveOrIndex
        );
      } else if (solveOrIndex && typeof solveOrIndex === "object") {
        const solveRef = solveOrIndex.solveRef || null;
        practiceIndex = (practiceSolves || []).findIndex(
          (solve) => solve?.solveRef === solveRef
        );
      }

      if (practiceIndex < 0) return;
      deletePracticeTime(practiceIndex, options);
      return;
    }

    const ev = String(eventKeyParam || "").toUpperCase();
    if (!ev) return;
    const requireConfirm = options?.requireConfirm === true;

    let solveRefToDelete = null;
    let solveIndex = -1;
    let targetSolve = null;
    const eventSolves = Array.isArray(sessions?.[ev]) ? sessions[ev] : [];

    const resolveRef = (ref) => resolvedPendingRefsRef.current.get(ref) || ref;

    if (typeof solveOrIndex === "string") {
      solveRefToDelete = resolveRef(solveOrIndex);
      solveIndex = eventSolves.findIndex((solve) => solve?.solveRef === solveRefToDelete);
      targetSolve = solveIndex >= 0 ? eventSolves[solveIndex] : null;
    } else if (typeof solveOrIndex === "number") {
      const s = eventSolves[solveOrIndex];
      solveRefToDelete = s?.solveRef || null;
      solveIndex = solveOrIndex;
      targetSolve = s || null;
    } else if (solveOrIndex && typeof solveOrIndex === "object") {
      solveRefToDelete = resolveRef(solveOrIndex.solveRef || null);
      solveIndex = eventSolves.findIndex((solve) => solve?.solveRef === solveRefToDelete);
      targetSolve = solveIndex >= 0 ? eventSolves[solveIndex] : solveOrIndex;
    }

    if (!solveRefToDelete) return;
    if (
      requireConfirm &&
      !window.confirm("Delete this solve? You can undo it right after.")
    ) {
      return;
    }

    deletedSolveRefsRef.current.add(solveRefToDelete);

    if (targetSolve) {
      setDeleteUndoState({
        source: "session",
        eventKey: ev,
        sessionID: String(targetSolve?.sessionID || targetSolve?.SessionID || currentSession || "main"),
        index: solveIndex >= 0 ? solveIndex : eventSolves.length - 1,
        solve: targetSolve,
        persisted:
          isSignedIn &&
          !!user?.UserID &&
          typeof targetSolve?.solveRef === "string" &&
          targetSolve.solveRef.startsWith("SOLVE#"),
      });
      queueDeleteUndoToast();
    }

    setSessions((prev) => {
      const arr = Array.isArray(prev?.[ev]) ? prev[ev] : [];
      return {
        ...(prev || {}),
        [ev]: removeSolveAndShiftIndices(arr, solveRefToDelete, targetSolve),
      };
    });
    adjustSessionSolveCount(
      ev,
      String(targetSolve?.sessionID || targetSolve?.SessionID || currentSession || "main"),
      -1,
      eventSolves.length || 0
    );

    // Still being created - nothing to delete server-side yet. addSolve's
    // replacePendingSolve deletes the saved copy once the create resolves.
    if (isPendingSolveRef(solveRefToDelete)) {
      pendingSolveEditsRef.current.set(solveRefToDelete, {
        ...(pendingSolveEditsRef.current.get(solveRefToDelete) || {}),
        deleted: true,
      });
      return;
    }

    if (isSignedIn && user) {
      try {
        await runDb("Deleting solve", () =>
          deleteSolve(user.UserID, solveRefToDelete, {
            event: ev,
            sessionID: String(targetSolve?.sessionID || targetSolve?.SessionID || currentSession || "main"),
          })
        );
        setStatsMutationTick((t) => t + 1);
      } catch (err) {
        deletedSolveRefsRef.current.delete(solveRefToDelete);
        if (targetSolve) {
          setSessions((prev) => {
            const arr = Array.isArray(prev?.[ev]) ? prev[ev] : [];
            const restoreIndex =
              solveIndex >= 0 ? Math.min(Math.max(solveIndex, 0), arr.length) : arr.length;
            return {
              ...(prev || {}),
              [ev]: insertSolveAndShiftIndices(arr, restoreIndex, targetSolve),
            };
          });
          adjustSessionSolveCount(
            ev,
            String(targetSolve?.sessionID || targetSolve?.SessionID || currentSession || "main"),
            1,
            Math.max(0, eventSolves.length - 1)
          );
          setDeleteUndoState(null);
          setShowDeleteUndoToast(false);
        }
        alert("Failed to delete solve");
        console.error(err);
      }
    }
  };

  const publishPost = async ({
    note,
    event,
    solveList = [],
    comments = [],
    postType,
    statShare,
  }) => {
    if (!user) return;

    try {
      await runDb("Creating post", () =>
        createPost(user.UserID, note, event, solveList, comments, {
          postType,
          statShare,
        })
      );
      const posts = await getPosts(user.UserID);
      setUser((prev) => ({
        ...prev,
        Posts: posts,
      }));
      setSocialRefreshTick((t) => t + 1);
    } catch (err) {
      console.error("Error adding post:", err);
      throw err;
    }
  };

  const publishConversationPost = async ({
    conversationID,
    note,
    event,
    solveList = [],
    postType,
    statShare,
  }) => {
    if (!user) return;

    try {
      const payloadText = encodeSharedPostPayload({
        note: String(note || "").trim(),
        postType: postType || (statShare ? "stat-share" : "solve"),
        solveList,
        statShare,
      });

      await runDb("Sending shared post", () =>
        sendMessage(
          conversationID,
          user.UserID,
          payloadText,
          {
            note: String(note || "").trim(),
            messageType: "SHARED_POST",
            postType: postType || (statShare ? "stat-share" : "solve"),
            solveList,
            statShare,
          }
        )
      );
      setSocialRefreshTick((t) => t + 1);
    } catch (err) {
      console.error("Error sending shared post to conversation:", err);
      throw err;
    }
  };

  const closeShareComposer = (published = false) => {
    const resolve = shareComposerResolveRef.current;
    shareComposerResolveRef.current = null;
    setShareComposer({
      isOpen: false,
      post: null,
      caption: "",
      targetType: "feed",
      availableConversations: [],
      selectedConversationID: "",
      isSubmitting: false,
      isLoadingDestinations: false,
      error: "",
    });
    if (typeof resolve === "function") resolve(published);
  };

  const addPost = async (post) => {
    if (!user || !post) return false;

    return new Promise((resolve) => {
      shareComposerResolveRef.current = resolve;
      setShareComposer({
        isOpen: true,
        post,
        caption: String(post.note || ""),
        targetType: "feed",
        availableConversations: [],
        selectedConversationID: "",
        availableGroups: [],
        groupsStatus: "loading",
        selectedGroupID: "",
        isSubmitting: false,
        isLoadingDestinations: true,
        error: "",
      });

      getMyClubs()
        .then((availableGroups) =>
          setShareComposer((prev) =>
            prev.isOpen && prev.post === post ? { ...prev, availableGroups, groupsStatus: "ready" } : prev
          )
        )
        .catch((err) => {
          console.warn("Failed to load your groups for share composer", err);
          setShareComposer((prev) =>
            prev.isOpen && prev.post === post ? { ...prev, groupsStatus: "failed" } : prev
          );
        });

      Promise.all([
        getConversations(user.UserID, 200).catch((err) => {
          console.warn("Failed to load conversations for share composer", err);
          return [];
        }),
        getGroups(user.UserID).catch((err) => {
          console.warn("Failed to load groups for share composer", err);
          return [];
        }),
      ])
        // Everyone whose name or picture the list shows, friend or not.
        .then(async ([conversations, groups]) => {
          const ids = [
            ...(Array.isArray(user.Friends) ? user.Friends : []),
            ...conversations.flatMap((conversation) => [
              conversation?.OtherUserID,
              ...(conversation?.MemberIDs || []).slice(0, MAX_AVATAR_MEMBERS),
            ]),
          ].filter((id) => id !== user.UserID);
          const profilesByID = await getProfiles(ids).catch((err) => {
            console.warn("Failed to load profiles for share composer", err);
            return {};
          });
          return [conversations, groups, profilesByID];
        })
        .then(([conversations, groups, profilesByID]) => {
          const groupsByConversationID = Object.fromEntries(
            (Array.isArray(groups) ? groups : [])
              .map((group) => [String(group?.ConversationID || "").trim(), group])
              .filter(([conversationID]) => conversationID)
          );

          const conversationOptions = [];
          const seen = new Set();

          (Array.isArray(conversations) ? conversations : []).forEach((conversation) => {
            const conversationID = String(conversation?.ConversationID || "").trim();
            if (!conversationID || seen.has(conversationID)) return;

            const conversationType = String(conversation?.ConversationType || "DM").toUpperCase();
            const otherUserID = String(conversation?.OtherUserID || "").trim();
            const group = groupsByConversationID[conversationID] || null;
            const friendProfile = profilesByID[otherUserID] || null;
            const baseName =
              conversationType === "GROUP"
                ? group?.Name ||
                  conversation?.Name ||
                  conversation?.DisplayName ||
                  conversationID
                : friendProfile?.Name ||
                  friendProfile?.name ||
                  conversation?.DisplayName ||
                  otherUserID ||
                  conversationID;

            conversationOptions.push({
              ...(conversationType === "GROUP"
                ? {
                    memberProfiles: buildConversationMembers(
                      (conversation?.MemberIDs || []).slice(0, MAX_AVATAR_MEMBERS),
                      profilesByID,
                      user
                    ),
                  }
                : buildConversationMembers([otherUserID], profilesByID, user)[0]),
              conversationID,
              label: baseName,
              type: conversationType,
            });
            seen.add(conversationID);
          });

          (Array.isArray(user.Friends) ? user.Friends : []).forEach((friendID) => {
            const conversationID = buildLegacyDmConversationID(user.UserID, friendID);
            if (!conversationID || seen.has(conversationID)) return;
            const friend = buildConversationMembers([friendID], profilesByID, user)[0];
            conversationOptions.push({ ...friend, conversationID, label: friend.name, type: "DM" });
            seen.add(conversationID);
          });

          conversationOptions.sort((a, b) => a.label.localeCompare(b.label));

          setShareComposer((prev) => {
            if (!prev.isOpen || prev.post !== post) return prev;
            return {
              ...prev,
              availableConversations: conversationOptions,
              isLoadingDestinations: false,
            };
          });
        })
        .catch((err) => {
          console.warn("Failed to load share destinations", err);
          setShareComposer((prev) => {
            if (!prev.isOpen || prev.post !== post) return prev;
            return {
              ...prev,
              availableConversations: [],
              isLoadingDestinations: false,
            };
          });
        });
    });
  };

  const addPostToProfile = async (post) => {
    if (!user || !post) return { status: "error" };

    const serializeProfileSolve = (solve, fallbackIndex = null) => {
      if (!solve || typeof solve !== "object") return null;

      const fullIndex = Number(solve?.fullIndex);
      return {
        solveRef: solve?.solveRef || solve?.SK || solve?.SolveID || null,
        fullIndex: Number.isFinite(fullIndex) ? fullIndex : fallbackIndex,
        time: Number.isFinite(Number(solve?.time)) ? Number(solve.time) : null,
        rawTimeMs: Number.isFinite(Number(solve?.rawTimeMs))
          ? Number(solve.rawTimeMs)
          : Number.isFinite(Number(solve?.RawTimeMs))
            ? Number(solve.RawTimeMs)
            : null,
        finalTimeMs: Number.isFinite(Number(solve?.finalTimeMs))
          ? Number(solve.finalTimeMs)
          : Number.isFinite(Number(solve?.FinalTimeMs))
            ? Number(solve.FinalTimeMs)
            : Number.isFinite(Number(solve?.time))
              ? Number(solve.time)
              : null,
        originalTime: Number.isFinite(Number(solve?.originalTime))
          ? Number(solve.originalTime)
          : Number.isFinite(Number(solve?.rawTimeMs))
            ? Number(solve.rawTimeMs)
            : null,
        scramble: solve?.scramble || solve?.Scramble || "",
        event: solve?.event || solve?.Event || post?.event || "333",
        penalty: solve?.penalty ?? solve?.Penalty ?? null,
        note: solve?.note ?? solve?.Note ?? "",
        datetime: solve?.datetime || solve?.createdAt || solve?.CreatedAt || null,
        createdAt: solve?.createdAt || solve?.CreatedAt || solve?.datetime || null,
        sessionID:
          solve?.sessionID || solve?.SessionID || solve?.SessionId || solve?.sessionId || "main",
        sessionName:
          solve?.sessionName || solve?.SessionName || solve?.session || solve?.Session || "",
        tags: solve?.tags || solve?.Tags || {},
      };
    };

    const solveList = (Array.isArray(post?.solveList) ? post.solveList : [])
      .map((solve, index) => serializeProfileSolve(solve, index))
      .filter(Boolean);

    if (!solveList.length) return { status: "error" };

    const createdAt = new Date().toISOString();
    const nextItem =
      solveList.length === 1
        ? {
            chart: "solveCard",
            event: post?.event || solveList[0]?.event || "333",
            note: String(post?.note || solveList[0]?.note || "").trim(),
            createdAt,
            solve: solveList[0],
          }
        : {
            chart: "averageCard",
            event: post?.event || solveList[0]?.event || "333",
            note: String(post?.note || "").trim(),
            createdAt,
            solves: solveList,
          };
    const eventKey = normalizeProfileEventKey(nextItem.event || solveList[0]?.event || "333");
    const currentProfileSolvesByEvent = normalizeProfileEventSolvesMap(
      user?.ProfileSolvesByEvent || user?.profileSolvesByEvent
    );
    const nextProfileSolvesByEvent = {
      ...currentProfileSolvesByEvent,
      [eventKey]: {
        chart: nextItem.chart,
        event: eventKey,
        scramble: String(solveList[0]?.scramble || "").trim(),
        createdAt,
        note: nextItem.note || "",
        solve: nextItem.chart === "solveCard" ? nextItem.solve : null,
        solves: nextItem.chart === "averageCard" ? nextItem.solves : [],
      },
    };

    return saveItemToProfile(nextItem, { ProfileSolvesByEvent: nextProfileSolvesByEvent });
  };

  const closeProfileSavePicker = (result = { status: "cancelled" }) => {
    const resolve = profileSaveResolveRef.current;
    profileSaveResolveRef.current = null;
    setProfileSavePicker({
      isOpen: false,
      item: null,
      extraUpdates: null,
      isSubmitting: false,
      error: "",
    });
    if (typeof resolve === "function") resolve(result);
  };

  // Opens the list picker; resolves with { status: "added" | "exists" | "cancelled" }.
  const saveItemToProfile = (item, extraUpdates = null) => {
    if (!user || !item) return Promise.resolve({ status: "error" });

    return new Promise((resolve) => {
      profileSaveResolveRef.current = resolve;
      setProfileSavePicker({
        isOpen: true,
        item,
        extraUpdates,
        isSubmitting: false,
        error: "",
      });
    });
  };

  const handleConfirmProfileSave = async ({ listIDs = [], newListNames = [] }) => {
    const { item, extraUpdates } = profileSavePicker;
    if (!user || !item || profileSavePicker.isSubmitting) return;

    setProfileSavePicker((prev) => ({ ...prev, isSubmitting: true, error: "" }));

    const fallbackVisibleStats = [
      { chart: "statsSummary", scope: "all-events", viewMode: "standard" },
      { chart: "lineChart", event: "333", session: "all" },
      { chart: "pieChart" },
    ];
    let nextVisibleStats =
      Array.isArray(user?.VisibleStats) && user.VisibleStats.length > 0
        ? user.VisibleStats
        : fallbackVisibleStats;
    const statuses = [];
    const fullListNames = [];

    if (listIDs.includes(PROFILE_MAIN_LIST_ID)) {
      const result = addItemToList(nextVisibleStats, item);
      nextVisibleStats = result.items;
      statuses.push(result.status);
      if (result.status === "full") fullListNames.push("Profile page");
    }

    const createdLists = newListNames.map((name) => createStatList(name));
    const createdIDs = new Set(createdLists.map((list) => list.id));
    const nextStatLists = [...normalizeStatLists(user?.StatLists), ...createdLists].map((list) => {
      if (!listIDs.includes(list.id) && !createdIDs.has(list.id)) return list;
      const result = addItemToList(list.items, item);
      statuses.push(result.status);
      if (result.status === "full") fullListNames.push(list.name);
      return { ...list, items: result.items };
    });

    if (fullListNames.length) {
      setProfileSavePicker((prev) => ({
        ...prev,
        isSubmitting: false,
        error: `${fullListNames.join(", ")} is full. Remove something from it first.`,
      }));
      return;
    }

    const updates = {
      ...(extraUpdates || {}),
      ...(listIDs.includes(PROFILE_MAIN_LIST_ID) ? { VisibleStats: nextVisibleStats } : {}),
      StatLists: serializeStatLists(nextStatLists),
    };

    try {
      await runDb("Saving profile stats", () => updateUser(user.UserID, updates));
      setUser((prev) => ({
        ...(prev || {}),
        ...updates,
        ...(updates.ProfileSolvesByEvent
          ? { profileSolvesByEvent: updates.ProfileSolvesByEvent }
          : {}),
      }));
      lastProfileSaveListIDsRef.current = [
        ...listIDs,
        ...createdLists.map((list) => list.id),
      ];
      closeProfileSavePicker({
        status: statuses.includes("added") ? "added" : "exists",
      });
    } catch (err) {
      console.error("Failed to save to profile:", err);
      setProfileSavePicker((prev) => ({
        ...prev,
        isSubmitting: false,
        error: "Failed to save to your profile.",
      }));
    }
  };

  const handleConfirmShareComposer = async () => {
    if (!shareComposer.post || shareComposer.isSubmitting) return;

    if (shareComposer.targetType === "message" && !shareComposer.selectedConversationID) {
      setShareComposer((prev) => ({
        ...prev,
        error: "Choose a conversation to share to.",
      }));
      return;
    }

    if (shareComposer.targetType === "group" && !shareComposer.selectedGroupID) {
      setShareComposer((prev) => ({ ...prev, error: "Choose a group to share to." }));
      return;
    }

    setShareComposer((prev) => ({
      ...prev,
      isSubmitting: true,
      error: "",
    }));

    try {
      if (shareComposer.targetType === "message") {
        await publishConversationPost({
          ...shareComposer.post,
          conversationID: shareComposer.selectedConversationID,
          note: shareComposer.caption.trim(),
        });
      } else if (shareComposer.targetType === "group") {
        const { event, solveList, statShare } = shareComposer.post;
        await runDb("Sharing to group", () =>
          createClubPost(shareComposer.selectedGroupID, {
            note: shareComposer.caption.trim(),
            event,
            solveList,
            statShare,
          })
        );
      } else {
        await publishPost({
          ...shareComposer.post,
          note: shareComposer.caption.trim(),
        });
      }
      closeShareComposer(true);
    } catch (err) {
      setShareComposer((prev) => ({
        ...prev,
        isSubmitting: false,
        error: err?.message || "Failed to share post.",
      }));
    }
  };

  const deletePost = async (timestamp) => {
    if (!user) return;

    try {
      await runDb("Deleting post", () => deletePostFromDB(user.UserID, timestamp));
    } catch (err) {
      console.error("Error deleting post:", err);
    }
  };

  const leaveSharedRun = useCallback(() => {
    hostedRoomPromptDismissRef.current = "";
    restorePreviousSessionAfterShared();
  }, [restorePreviousSessionAfterShared]);

  const handleEventChange = async (event) => {
    await switchToEvent(event.target.value);
  };

  useEffect(() => {
    return () => {
      if (scrambleCopyTimeoutRef.current) {
        clearTimeout(scrambleCopyTimeoutRef.current);
      }
    };
  }, []);

  const showScrambleCopyFeedback = useCallback((status) => {
    if (scrambleCopyTimeoutRef.current) {
      clearTimeout(scrambleCopyTimeoutRef.current);
    }

    setScrambleCopyFeedback(status);
    scrambleCopyTimeoutRef.current = setTimeout(() => {
      setScrambleCopyFeedback("idle");
    }, 1600);
  }, []);

  const copyTextToClipboard = useCallback(async (text) => {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.setAttribute("readonly", "");
    textArea.style.position = "fixed";
    textArea.style.opacity = "0";
    textArea.style.pointerEvents = "none";
    document.body.appendChild(textArea);
    textArea.select();

    try {
      const success = document.execCommand("copy");
      if (!success) {
        throw new Error("execCommand copy failed");
      }
    } finally {
      document.body.removeChild(textArea);
    }
  }, []);

  const onScrambleClick = async () => {
    const scrambleText = displayedScramble || "";
    if (!scrambleText) {
      showScrambleCopyFeedback("empty");
      return;
    }

    try {
      await copyTextToClipboard(scrambleText);
      showScrambleCopyFeedback("copied");
    } catch (error) {
      console.error("Failed to copy scramble: ", error);
      showScrambleCopyFeedback("error");
    }
  };

  const handleShowSignInPopup = () => setShowSignInPopup(true);
  const handleCloseSignInPopup = () => setShowSignInPopup(false);
  const homeEventSelectorRef = useRef(null);

  const handleSignOut = () => {
    clearAuthToken();
    setShowSettingsPopup(false);
    setShowSignInPopup(false);
    setDeleteUndoState(null);
    setShowDeleteUndoToast(false);
    navigate("/");
    setIsSignedIn(false);
    setUser(null);
    setSessionsList([]);
    setCustomEvents([]);
    setSessions(sessionsWithGuestSolves());
    setSharedStatsUser(null);
    setSharedStatsSessions({});
    setSharedStatsSessionsList([]);
    setSharedStatsSessionStats({});
    setSharedStatsLoading(false);
    setSharedStatsDeniedReason("");
    setScrambles({});
    clearScrambleQueue();
    setSessionStats({});
    setStatsMutationTick(0);
    setCurrentEvent("333");
    setCurrentSession("main");
    setNavPrefs(DEFAULT_NAV_PREFS);
    setTagConfig(DEFAULT_TAG_CONFIG);
    setStatsSettingsContext({
      eventLabel: "333",
      sessionLabel: "main",
      isAllEventsMode: false,
      canRecomputeOverall: false,
      canImport: false,
      canExport: false,
      loadingOverallStats: false,
      recomputeStatusText: "",
      importBusy: false,
      exportBusy: false,
      isStatsRouteActive: false,
    });
    setSelectedAverageSolves([]);
    setSelectedAverageSolve(null);
    setSharedSession(null);
    setSharedIndex(0);
    sharedReturnTargetRef.current = null;
    setShowPlayerBar(true);
    setActiveSessionObj(null);
    setRelayLegIndex(0);
    setRelayLegTimes([]);
    setRelayScrambles([]);
    setRelayLegs([]);
    // The queue was just cleared; if the event was already 333 the
    // currentEvent-driven sync effect won't re-run, so refill it here.
    syncScrambleQueue("333", 10).catch((err) => {
      console.error("Failed to sync scramble queue after sign-out:", err);
    });
  };

  // Restore the session on reload from the stored token, and drop to
  // signed-out when the server rejects the token (expired, secret rotated).
  const authRestoreRef = useRef(false);
  useEffect(() => {
    if (authRestoreRef.current) return undefined;
    authRestoreRef.current = true;

    if (getAuthToken() && !isSignedIn) {
      authFetchMe()
        .then((me) => {
          if (me?.userID && me?.profileExists) return applySignedInProfile(me.userID);
          clearAuthToken();
          return null;
        })
        .catch((error) => {
          console.warn("Could not restore the signed-in session:", error);
        });
    }

    const onExpired = () => handleSignOut();
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!isViewingSharedStats) {
      setSharedStatsUser(null);
      setSharedStatsSessions({});
      setSharedStatsSessionsList([]);
      setSharedStatsSessionStats({});
      setSharedStatsLoading(false);
      setSharedStatsDeniedReason("");
      return () => {
        cancelled = true;
      };
    }

    if (!user?.UserID) {
      setSharedStatsDeniedReason("Sign in to view shared stats.");
      setSharedStatsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setSharedStatsLoading(true);
    setSharedStatsDeniedReason("");

    const loadSharedStats = async () => {
      try {
        const profile = await getUser(statsSharedUserID);

        // The server decides (privacy settings + share list).
        if (profile?.Viewer?.canView?.fullStats !== true) {
          if (!cancelled) {
            setSharedStatsUser(profile || null);
            setSharedStatsSessions({});
            setSharedStatsSessionsList([]);
            setSharedStatsSessionStats({});
            setSharedStatsDeniedReason(`@${statsSharedUserID} hasn't shared full stats with you.`);
            setSharedStatsLoading(false);
          }
          return;
        }

        const sessionItems = await getSessions(statsSharedUserID);
        const statsByEvent = {};

        for (const session of sessionItems) {
          const ev = String(session?.Event || "").toUpperCase();
          const sid = String(session?.SessionID || "main");
          if (!ev) continue;
          if (!statsByEvent[ev]) statsByEvent[ev] = {};
          statsByEvent[ev][sid] = session?.Stats || null;
        }

        if (!cancelled) {
          setSharedStatsUser({ ...profile, UserID: statsSharedUserID });
          setSharedStatsSessions({});
          setSharedStatsSessionsList(sessionItems);
          setSharedStatsSessionStats(statsByEvent);
          setSharedStatsDeniedReason("");
          setSharedStatsLoading(false);
        }
      } catch (error) {
        console.error("Failed to load shared stats view:", error);
        if (!cancelled) {
          setSharedStatsUser(null);
          setSharedStatsSessions({});
          setSharedStatsSessionsList([]);
          setSharedStatsSessionStats({});
          setSharedStatsDeniedReason("Could not load shared stats right now.");
          setSharedStatsLoading(false);
        }
      }
    };

    loadSharedStats();

    return () => {
      cancelled = true;
    };
  }, [isViewingSharedStats, statsSharedUserID, user?.UserID]);

  const openEventSelector = () => {
    homeEventSelectorRef.current?.open?.();
  };

  const openSharedMatch = useCallback(() => {
    setShowPlayerBar(true);

    navigate("/social", {
      state: {
        openMessages: true,
        conversationID: sharedSession?.conversationID || "",
        sharedID: sharedSession?.sharedID || "",
        scrollToShared: true,
      },
    });
  }, [navigate, sharedSession]);

  const baseCurrentSolves = useMemo(() => {
    if (practiceMode) return practiceSolves || [];

    const ev = String(eventKey || "").toUpperCase();
    const sid = String(currentSession || "main");
    const eventSolves = Array.isArray(sessions?.[ev]) ? sessions[ev] : [];

    return eventSolves.filter(
      (solve) => String(solve?.sessionID || solve?.SessionID || "main") === sid
    );
  }, [currentSession, eventKey, practiceMode, practiceSolves, sessions]);
  const currentSessionStatsForEvent = useMemo(() => {
    const ev = String(eventKey || "").toUpperCase();
    const sid = String(currentSession || "main");
    const cached = sessionStats?.[ev]?.[sid] || null;

    if (practiceMode) return cached;

    const cachedSolveCountTotal = Number(
      cached?.SolveCountTotal ??
        cached?.solveCountTotal ??
        cached?.SolveCount ??
        cached?.solveCount
    );
    const hasFullCurrentSessionCoverage =
      Number.isFinite(cachedSolveCountTotal) &&
      cachedSolveCountTotal >= 0 &&
      baseCurrentSolves.length >= cachedSolveCountTotal;

    if (cached && !hasFullCurrentSessionCoverage) {
      return cached;
    }

    // Every solve in the session is loaded, so the loaded solves are the truth for
    // best/worst single. The cached stats can still name a solve that was just
    // deleted (they only refresh once the server answers), so they are replaced
    // here rather than merged.
    const bestSolve = findBestSingleSolve(baseCurrentSolves);
    const worstSolve = findWorstSingleSolve(baseCurrentSolves);
    const bestSolveMs = Number(bestSolve?.time ?? bestSolve?.finalTimeMs);
    const worstSolveMs = Number(worstSolve?.time ?? worstSolve?.finalTimeMs);

    if (!cached && !bestSolve && !worstSolve) return null;

    const next = { ...(cached || {}) };

    next.BestSingleMs = Number.isFinite(bestSolveMs) ? bestSolveMs : null;
    next.BestSingleSolveSK = bestSolve ? bestSolve?.solveRef || bestSolve?.SK || null : null;
    next.BestSingleAt = bestSolve
      ? bestSolve?.createdAt || bestSolve?.datetime || bestSolve?.CreatedAt || bestSolve?.DateTime || null
      : null;

    next.WorstSingleMs = Number.isFinite(worstSolveMs) ? worstSolveMs : null;
    next.WorstSingleSolveSK = worstSolve ? worstSolve?.solveRef || worstSolve?.SK || null : null;

    return next;
  }, [baseCurrentSolves, currentSession, eventKey, practiceMode, sessionStats]);
  const currentSessionTotalSolveCount = Number(
    currentSessionStatsForEvent?.SolveCountTotal ??
      currentSessionStatsForEvent?.solveCountTotal ??
      currentSessionStatsForEvent?.SolveCount ??
      currentSessionStatsForEvent?.solveCount ??
      0
  );
  useEffect(() => {
    if (practiceMode) return;
    const ev = String(eventKey || "").toUpperCase();
    const sid = String(currentSession || "main");
    if (!ev) return;

    const eventSolves = Array.isArray(sessions?.[ev]) ? sessions[ev] : [];
    const sessionSolves = eventSolves.filter(
      (solve) => String(solve?.sessionID || solve?.SessionID || "main") === sid
    );
    if (!sessionSolves.length) return;

    const hasExplicitIndices = sessionSolves.every((solve) =>
      Number.isFinite(Number(solve?.fullIndex))
    );
    if (hasExplicitIndices) return;
    if (
      !Number.isFinite(currentSessionTotalSolveCount) ||
      currentSessionTotalSolveCount < sessionSolves.length
    ) {
      return;
    }

    setSessions((prev) => {
      const arr = Array.isArray(prev?.[ev]) ? prev[ev] : [];
      const targetSessionSolves = arr.filter(
        (solve) => String(solve?.sessionID || solve?.SessionID || "main") === sid
      );
      const otherSessions = arr.filter(
        (solve) => String(solve?.sessionID || solve?.SessionID || "main") !== sid
      );
      const stillMissing = targetSessionSolves.some(
        (solve) => !Number.isFinite(Number(solve?.fullIndex))
      );
      if (!stillMissing) return prev;

      return {
        ...(prev || {}),
        [ev]: [
          ...otherSessions,
          ...assignExplicitSolveIndices(targetSessionSolves, currentSessionTotalSolveCount),
        ].sort((a, b) => {
          const ta = new Date(a?.datetime || "").getTime();
          const tb = new Date(b?.datetime || "").getTime();
          return ta - tb;
        }),
      };
    });
  }, [
    assignExplicitSolveIndices,
    currentSessionTotalSolveCount,
    currentSession,
    eventKey,
    practiceMode,
    sessions,
  ]);

  const currentSolves = useMemo(() => {
    const items = Array.isArray(baseCurrentSolves) ? baseCurrentSolves : [];
    if (!items.length) return [];

    const hasExplicitIndices = items.every((solve) => Number.isFinite(Number(solve?.fullIndex)));
    if (hasExplicitIndices) return items;

    const totalCount =
      Number.isFinite(currentSessionTotalSolveCount) && currentSessionTotalSolveCount > 0
        ? currentSessionTotalSolveCount
        : items.length;
    const startIndex = Math.max(totalCount - items.length, 0);

    return items.map((solve, index) => ({
      ...solve,
      fullIndex: startIndex + index,
    }));
  }, [baseCurrentSolves, currentSessionTotalSolveCount]);

  const latestSolveRestorableTags = useMemo(() => {
    const latestSolve = currentSolves[currentSolves.length - 1];
    const rawTags =
      latestSolve?.tags && typeof latestSolve.tags === "object" ? latestSolve.tags : null;
    if (!rawTags) return null;

    const nextSelection = makeEmptyTagSelection();
    let hasRestorableTag = false;

    for (const field of SHARED_TAG_FIELDS) {
      if (
        field === "TimerInput" ||
        field === "SolveSource" ||
        field === "Mishap" ||
        field === "Alg_OLL" ||
        field === "Alg_PLL" ||
        field === "Alg_CMLL" ||
        field === "Alg_CLL"
      ) {
        continue;
      }
      const rawValue = String(rawTags?.[field] || "").trim();
      if (!rawValue) continue;

      nextSelection[field] = String(normalizeAlgorithmTagValue(field, rawValue) || "").trim();
      if (nextSelection[field]) hasRestorableTag = true;
    }

    return hasRestorableTag ? nextSelection : null;
  }, [currentSolves]);

  const hasManualCurrentTags = useMemo(
    () =>
      SHARED_TAG_FIELDS.some((field) => {
        if (field === "TimerInput" || field === "SolveSource") return false;
        return !!String(currentTags?.[field] || "").trim();
      }),
    [currentTags]
  );

  const showLoadLastSolveTagsButton =
    isHomePage &&
    !(sharedSession && !isHostedSharedSession(sharedSession)) &&
    !isRelayActive &&
    !practiceMode &&
    !hasManualCurrentTags &&
    !!latestSolveRestorableTags;

  const loadTagsFromLastSolve = useCallback(() => {
    if (!latestSolveRestorableTags) return;

    handleCurrentTagDefaultsChange(latestSolveRestorableTags);
    rememberTagSelectionValues(latestSolveRestorableTags);
  }, [handleCurrentTagDefaultsChange, latestSolveRestorableTags, rememberTagSelectionValues]);

  useEffect(() => {
    currentSolvesRef.current = currentSolves;
  }, [currentSolves]);

  const rememberLatestCreatedSolve = useCallback((eventCode, solveRef) => {
    latestCreatedSolveRef.current = {
      event: String(eventCode || "").trim().toUpperCase(),
      solveRef: String(solveRef || "").trim(),
    };
  }, []);

  const flushPendingPostSolveTagSaves = useCallback(async () => {
    if (postSolveTagSaveTimeoutRef.current) {
      clearTimeout(postSolveTagSaveTimeoutRef.current);
      postSolveTagSaveTimeoutRef.current = null;
    }

    const pendingEntries = Array.from(pendingPostSolveTagSavesRef.current.values());
    pendingPostSolveTagSavesRef.current = new Map();

    if (!pendingEntries.length || !isSignedIn || !user?.UserID) return;

    // Serialize with any earlier flush so an older tag set can't land after a newer one.
    const previousFlush = postSolveTagFlushChainRef.current;
    let releaseFlush;
    postSolveTagFlushChainRef.current = new Promise((resolve) => {
      releaseFlush = resolve;
    });
    try {
      await previousFlush;
    } catch (_) {}

    try {
    for (const rawPendingSave of pendingEntries) {
      const resolvedRef =
        resolvedPendingRefsRef.current.get(rawPendingSave.solveRef) || rawPendingSave.solveRef;
      // Still being created: hold the tags; replacePendingSolve saves them.
      if (isPendingSolveRef(resolvedRef)) {
        const prevEdits = pendingSolveEditsRef.current.get(resolvedRef) || {};
        pendingSolveEditsRef.current.set(resolvedRef, {
          ...prevEdits,
          tagUpdates: { ...(prevEdits.tagUpdates || {}), ...(rawPendingSave.tags || {}) },
        });
        continue;
      }
      const pendingSave = { ...rawPendingSave, solveRef: resolvedRef };
      try {
        const res = await runDb(
          "Updating solve tags",
          () =>
            updateSolve(
              user.UserID,
              pendingSave.solveRef,
              {
                Tags: pendingSave.tags,
              },
              {
                existingItem:
                  currentSolvesRef.current.find((solve) => solve?.solveRef === pendingSave.solveRef) || null,
              }
            ),
          { showStatus: false }
        );

        const savedSolve = normalizeSolve(res);
        if (savedSolve?.solveRef) {
          rememberLatestCreatedSolve(
            pendingSave.event,
            savedSolve.solveRef || pendingSave.solveRef
          );
          setSessions((prev) => ({
            ...(prev || {}),
            [pendingSave.event]: (prev?.[pendingSave.event] || []).map((solve) =>
              solve?.solveRef === pendingSave.solveRef ? savedSolve : solve
            ),
          }));
        }
      } catch (err) {
        console.error("Failed to update solve tags:", err);
      }
    }
    } finally {
      releaseFlush();
    }
  }, [isSignedIn, rememberLatestCreatedSolve, runDb, user?.UserID]);

  const schedulePostSolveTagSave = useCallback(
    (eventCode, solveRef, tags) => {
      const normalizedSolveRef = String(solveRef || "").trim();
      const normalizedEvent = String(eventCode || "").trim().toUpperCase();

      if (!normalizedSolveRef || !normalizedEvent) return;

      pendingPostSolveTagSavesRef.current.set(normalizedSolveRef, {
        event: normalizedEvent,
        solveRef: normalizedSolveRef,
        tags: { ...(tags || {}) },
      });

      if (postSolveTagSaveTimeoutRef.current) {
        clearTimeout(postSolveTagSaveTimeoutRef.current);
      }

      postSolveTagSaveTimeoutRef.current = setTimeout(() => {
        flushPendingPostSolveTagSaves();
      }, POST_SOLVE_TAG_SAVE_DEBOUNCE_MS);
    },
    [flushPendingPostSolveTagSaves]
  );

  const applyPostSolveTagBinding = useCallback(
    async (updates = {}) => {
      // Tag bindings work on the home timer and in player-bar mode (the bar's timer
      // feeds the same current session).
      const timerSurfaceActive = isHomePage || (playerBarVisible && !playerBarSuppressed);
      if (
        !timerSurfaceActive ||
        (sharedSession && !isHostedSharedSession(sharedSession)) ||
        isRelayActive ||
        !POST_SOLVE_TAG_EVENTS.has(tagScopeEventKey)
      ) {
        return false;
      }

      const parityField = String(updates?.toggleParity || "").trim();
      if (
        parityField &&
        !getEventScopedAlgorithmFields(tagScopeEventKey).includes(parityField)
      ) {
        return false;
      }

      const latestSolveMarker = latestCreatedSolveRef.current;
      const visibleSolves = Array.isArray(currentSolvesRef.current) ? currentSolvesRef.current : [];
      const latestSolve =
        (latestSolveMarker?.solveRef
          ? visibleSolves.find((solve) => solve?.solveRef === latestSolveMarker.solveRef)
          : null) || visibleSolves[visibleSolves.length - 1];
      if (!latestSolve?.solveRef) return false;

      const currentParityValue = parityField
        ? String(latestSolve?.tags?.[parityField] || "").trim()
        : "";

      const normalizedUpdates = {
        // Method is only implied on 3x3 (OLL/PLL => CFOP); big cubes keep theirs.
        ...(updates?.Method && tagScopeEventKey === "333"
          ? { Method: String(updates.Method || "").trim() }
          : {}),
        ...(parityField ? { [parityField]: currentParityValue ? "" : "Yes" } : {}),
        ...(updates?.Alg_PLL
          ? { Alg_PLL: normalizeAlgorithmTagValue("Alg_PLL", updates.Alg_PLL) }
          : {}),
        ...(updates?.Alg_OLL
          ? { Alg_OLL: normalizeAlgorithmTagValue("Alg_OLL", updates.Alg_OLL) }
          : {}),
        ...(updates?.Alg_CMLL
          ? { Alg_CMLL: normalizeAlgorithmTagValue("Alg_CMLL", updates.Alg_CMLL) }
          : {}),
        ...(updates?.Alg_CLL
          ? { Alg_CLL: normalizeAlgorithmTagValue("Alg_CLL", updates.Alg_CLL) }
          : {}),
      };

      if (!Object.keys(normalizedUpdates).length) return false;

      const toastLabel = formatPostSolveTagToastLabel(normalizedUpdates);

      const nextSolveTags = {
        ...((latestSolve?.tags && typeof latestSolve.tags === "object") ? latestSolve.tags : {}),
        ...normalizedUpdates,
      };

      if (!nextSolveTags.TimerInput) {
        nextSolveTags.TimerInput =
          latestSolve?.tags?.TimerInput ||
          currentTags.TimerInput ||
          settings?.timerInput ||
          "Keyboard";
      }
      if (!nextSolveTags.SolveSource) {
        nextSolveTags.SolveSource =
          latestSolve?.tags?.SolveSource || currentTags.SolveSource || "Standard";
      }

      if (practiceMode) {
        setPracticeSolves((prev) =>
          (prev || []).map((solve) =>
            solve?.solveRef === latestSolve.solveRef
              ? {
                  ...solve,
                  tags: nextSolveTags,
                }
              : solve
          )
        );
        queuePostSolveTagToast(toastLabel);
        return true;
      }

      const normalizedEvent = String(
        latestSolve?.event || latestSolveMarker?.event || eventKey || ""
      ).toUpperCase();

      const targetRef =
        resolvedPendingRefsRef.current.get(latestSolve.solveRef) || latestSolve.solveRef;

      setSessions((prev) => ({
        ...(prev || {}),
        [normalizedEvent]: (prev?.[normalizedEvent] || []).map((solve) =>
          solve?.solveRef === latestSolve.solveRef || solve?.solveRef === targetRef
            ? {
                ...solve,
                tags: { ...(solve?.tags || {}), ...nextSolveTags },
              }
            : solve
        ),
      }));
      setStatsMutationTick((tick) => tick + 1);

      if (isPendingSolveRef(targetRef)) {
        // The create request is still in flight, so the server can't find this
        // ref yet. Hold the tag change; replacePendingSolve applies and saves it.
        const prevEdits = pendingSolveEditsRef.current.get(targetRef) || {};
        pendingSolveEditsRef.current.set(targetRef, {
          ...prevEdits,
          tagUpdates: { ...(prevEdits.tagUpdates || {}), ...normalizedUpdates },
        });
      } else {
        schedulePostSolveTagSave(normalizedEvent, targetRef, nextSolveTags);
      }

      queuePostSolveTagToast(toastLabel);
      return true;
    },
    [
      currentTags,
      eventKey,
      isHomePage,
      isRelayActive,
      practiceMode,
      queuePostSolveTagToast,
      schedulePostSolveTagSave,
      settings?.timerInput,
      sharedSession,
      playerBarVisible,
      playerBarSuppressed,
      tagScopeEventKey,
    ]
  );

  // Answers to the method prompt: retag the solve just done, and optionally
  // keep the new method selected for the next ones.
  const answerMethodPrompt = useCallback(
    (prompt, { forNextSolves = false } = {}) => {
      setMethodPrompt(null);
      if (!prompt?.detected) return;
      applyPostSolveTagBinding({ Method: prompt.detected });
      if (forNextSolves) {
        handleCurrentTagDefaultsChange({ ...(currentTags || {}), Method: prompt.detected });
      }
    },
    [applyPostSolveTagBinding, currentTags, handleCurrentTagDefaultsChange]
  );

  // A smart cube connected (Timer fires pts:smartCubeConnected). Read the
  // latest tags/settings through refs so the listener is registered once.
  const cubeModelPromptStateRef = useRef({ currentTags, settings });
  cubeModelPromptStateRef.current = { currentTags, settings };

  useEffect(() => {
    const onConnected = (e) => {
      const info = e?.detail || {};
      if (!info.mac && !info.name && !info.id) return;
      const { currentTags: tags, settings: s } = cubeModelPromptStateRef.current;
      const current = String(tags?.CubeModel || "").trim();
      const remembered = findSmartCubeModel(s?.smartCubeModels, info);
      if (remembered && remembered === current) {
        setCubeModelPrompt(null);
        return;
      }
      setCubeModelPromptNew("");
      setCubeModelPrompt({
        info,
        mode: remembered ? "switch" : "pick",
        remembered,
        current,
      });
    };
    window.addEventListener("pts:smartCubeConnected", onConnected);
    return () => window.removeEventListener("pts:smartCubeConnected", onConnected);
  }, []);

  // Select `model` as the Cube Model tag and remember it for this cube.
  const answerCubeModelPrompt = useCallback(
    (model) => {
      const prompt = cubeModelPrompt;
      setCubeModelPrompt(null);
      const value = String(model || "").trim();
      if (!prompt || !value) return;
      if (value !== String(currentTags?.CubeModel || "").trim()) {
        handleCurrentTagDefaultsChange({ ...(currentTags || {}), CubeModel: value });
      }
      if (value !== prompt.remembered) {
        updateSettings({
          smartCubeModels: rememberSmartCubeModel(settings?.smartCubeModels, prompt.info, value),
        });
      }
    },
    [cubeModelPrompt, currentTags, handleCurrentTagDefaultsChange, settings?.smartCubeModels, updateSettings]
  );

  const armPendingPostSolveTagChord = useCallback(
    (prefix = "", ollDigits = "") => {
      pendingPostSolveTagChordRef.current = prefix;
      pendingPostSolveOllDigitsRef.current = ollDigits;
      if (postSolveTagChordTimeoutRef.current) {
        clearTimeout(postSolveTagChordTimeoutRef.current);
      }
      postSolveTagChordTimeoutRef.current = setTimeout(() => {
        const pendingPrefix = pendingPostSolveTagChordRef.current;
        const pendingOllDigits = String(pendingPostSolveOllDigitsRef.current || "");
        pendingPostSolveTagChordRef.current = "";
        pendingPostSolveOllDigitsRef.current = "";
        postSolveTagChordTimeoutRef.current = null;

        if (!pendingPrefix && pendingOllDigits) {
          const pendingNumber = Number(pendingOllDigits);
          if (Number.isInteger(pendingNumber) && pendingNumber >= 1 && pendingNumber <= 57) {
            applyPostSolveTagBinding({
              Method: "CFOP",
              Alg_OLL: `OLL #${pendingNumber}`,
            });
          }
        }
      }, POST_SOLVE_TAG_CHORD_TIMEOUT_MS);
    },
    [applyPostSolveTagBinding]
  );
  const solvesSourceForDetail = currentSolves;
  const undoDeletedSolve = useCallback(async () => {
    const pending = deleteUndoState;
    if (!pending) return;

    setDeleteUndoState(null);
    setShowDeleteUndoToast(false);

    if (deleteUndoToastTimeoutRef.current) {
      clearTimeout(deleteUndoToastTimeoutRef.current);
      deleteUndoToastTimeoutRef.current = null;
    }

    if (pending.source === "practice") {
      setPracticeSolves((prev) => {
        const next = Array.isArray(prev) ? [...prev] : [];
        const insertIndex = Math.min(Math.max(Number(pending.index) || 0, 0), next.length);
        next.splice(insertIndex, 0, pending.solve);
        return next;
      });
      return;
    }

    const ev = String(pending.eventKey || "").toUpperCase();
    const sessionID = String(pending.sessionID || "main");
    const deletedSolve = pending.solve;
    const insertIndex = Math.min(
      Math.max(Number(pending.index) || 0, 0),
      Array.isArray(sessions?.[ev]) ? sessions[ev].length : 0
    );

    if (!ev || !deletedSolve) return;

    const deletedRef =
      typeof deletedSolve?.solveRef === "string" ? deletedSolve.solveRef.trim() : "";
    if (deletedRef) {
      deletedSolveRefsRef.current.delete(deletedRef);
    }

    // Deleted while its create was in flight: if the create hasn't resolved,
    // just cancel the queued delete; if it has, the server copy is gone and
    // has to be re-created like any persisted solve.
    let persisted = pending.persisted;
    if (isPendingSolveRef(deletedRef)) {
      const edits = pendingSolveEditsRef.current.get(deletedRef);
      if (edits) {
        const { deleted, ...rest } = edits;
        pendingSolveEditsRef.current.set(deletedRef, rest);
      } else if (deletedPendingSolveRefsRef.current.has(deletedRef)) {
        deletedPendingSolveRefsRef.current.delete(deletedRef);
        persisted = true;
      }
    }

    if (persisted) {
      if (!user?.UserID) {
        alert("Sign back in to undo that deleted solve.");
        return;
      }

      try {
        const restored = await runDb(
          "Restoring solve",
          () =>
            addSolveToDB(user.UserID, {
              event: ev,
              sessionID,
              rawTimeMs: Number(
                deletedSolve?.rawTimeMs ??
                  deletedSolve?.finalTimeMs ??
                  deletedSolve?.time ??
                  0
              ),
              penalty: deletedSolve?.penalty ?? null,
              scramble: deletedSolve?.scramble || "",
              note: deletedSolve?.note || "",
              createdAt:
                deletedSolve?.createdAt ||
                deletedSolve?.datetime ||
                new Date().toISOString(),
              tags: deletedSolve?.tags || {},
            }),
          { showStatus: false }
        );

        const restoredSolve = normalizeSolve(restored?.item);
        setSessions((prev) => {
          const arr = Array.isArray(prev?.[ev]) ? prev[ev] : [];
          return {
            ...(prev || {}),
            [ev]: insertSolveAndShiftIndices(arr, insertIndex, {
              ...restoredSolve,
              ...(Number.isFinite(Number(deletedSolve?.fullIndex))
                ? { fullIndex: Number(deletedSolve.fullIndex) }
                : {}),
            }),
          };
        });
        adjustSessionSolveCount(
          ev,
          sessionID,
          1,
          Array.isArray(sessions?.[ev]) ? sessions[ev].length : 0
        );
        setStatsMutationTick((t) => t + 1);
      } catch (err) {
        alert("Could not restore that solve.");
        console.error("Failed to undo deleted solve:", err);
      }
      return;
    }

    setSessions((prev) => {
      const arr = Array.isArray(prev?.[ev]) ? prev[ev] : [];
      return {
        ...(prev || {}),
        [ev]: insertSolveAndShiftIndices(arr, insertIndex, deletedSolve),
      };
    });
    adjustSessionSolveCount(
      ev,
      sessionID,
      1,
      Array.isArray(sessions?.[ev]) ? sessions[ev].length : 0
    );
  }, [deleteUndoState, sessions, user?.UserID, runDb, adjustSessionSolveCount]);

  const deleteLatestSolve = useCallback(() => {
    if (!isHomePage || (sharedSession && !isHostedSharedSession(sharedSession)) || isRelayActive) return false;

    const latestSolve = currentSolves[currentSolves.length - 1];
    if (!latestSolve?.solveRef) return false;

    deleteTime(eventKey, latestSolve.solveRef, { requireConfirm: true });
    return true;
  }, [isHomePage, sharedSession, isRelayActive, currentSolves, deleteTime, eventKey]);

  const applyPenaltyToLatestSolve = useCallback(
    (penalty) => {
      if (!isHomePage || (sharedSession && !isHostedSharedSession(sharedSession)) || isRelayActive) return false;

      const latestSolve = currentSolves[currentSolves.length - 1];
      const solveRef = latestSolve?.solveRef;

      if (!solveRef) return false;

      const rawTimeMs = Number(
        latestSolve?.rawTimeMs ?? latestSolve?.finalTimeMs ?? latestSolve?.time
      );
      if (!Number.isFinite(rawTimeMs)) return false;

      const currentPenalty = String(
        latestSolve?.penalty ?? latestSolve?.Penalty ?? ""
      ).trim().toUpperCase();
      const normalizedPenalty =
        penalty === "clear" || currentPenalty === penalty ? null : penalty;
      const nextTime = normalizedPenalty === "+2" ? rawTimeMs + 2000 : rawTimeMs;

      applyPenalty(solveRef, normalizedPenalty, nextTime);
      return true;
    },
    [isHomePage, sharedSession, isRelayActive, currentSolves, applyPenalty]
  );

  useEffect(() => {
    const pageAllowsPlayerBarToggle =
      location.pathname === "/stats" ||
      location.pathname === "/social" ||
      location.pathname === "/profile" ||
      location.pathname.startsWith("/profile/");

    const hasBlockingOverlay =
      showSettingsPopup ||
      showSignInPopup ||
      showManualSolveModal ||
      showOfflineSolvesModal ||
      !!selectedAverageSolve ||
      selectedAverageSolves.length > 0 ||
      !!shareComposer.isOpen;

    const handleShortcutKeyDown = (event) => {
      if (event.repeat) return;
      if (hasBlockingOverlay || isEditableTarget(event.target)) return;

      if (isPostSolveTagModifierEvent(event)) {
        postSolveTagModifierHeldRef.current = true;
        clearPendingPostSolveTagChord();
        consumePostSolveTagEvent(event);
        return;
      }

      const plainLetterKey = getPlainLetterKey(event);
      const plainDigitKey = getPlainDigitKey(event);
      if (plainLetterKey && postSolveTagModifierHeldRef.current) {
        const pendingPrefix = pendingPostSolveTagChordRef.current;
        if (pendingPrefix) {
          const chordValue = POST_SOLVE_PLL_CHORD_BINDINGS?.[pendingPrefix]?.[plainLetterKey];
          clearPendingPostSolveTagChord();

          if (chordValue) {
            consumePostSolveTagEvent(event);
            applyPostSolveTagBinding({
              Method: "CFOP",
              Alg_PLL: chordValue,
            });
            return;
          }
        }

        const parityField = POST_SOLVE_PARITY_BINDINGS[plainLetterKey];
        if (parityField) {
          clearPendingPostSolveTagChord();
          consumePostSolveTagEvent(event);
          applyPostSolveTagBinding({ toggleParity: parityField });
          return;
        }

        const directValue = POST_SOLVE_PLL_DIRECT_BINDINGS[plainLetterKey];
        if (directValue) {
          clearPendingPostSolveTagChord();
          consumePostSolveTagEvent(event);
          applyPostSolveTagBinding({
            Method: "CFOP",
            Alg_PLL: directValue,
          });
          return;
        }

        if (POST_SOLVE_PLL_CHORD_BINDINGS[plainLetterKey]) {
          armPendingPostSolveTagChord(plainLetterKey);
          consumePostSolveTagEvent(event);
          return;
        }
      } else if (
        plainDigitKey &&
        postSolveTagModifierHeldRef.current &&
        !pendingPostSolveTagChordRef.current
      ) {
        const existingDigits = String(pendingPostSolveOllDigitsRef.current || "");
        const nextDigits = `${existingDigits}${plainDigitKey}`;

        if (nextDigits === "0") {
          clearPendingPostSolveTagChord();
          consumePostSolveTagEvent(event);
          applyPostSolveTagBinding({
            Method: "CFOP",
            Alg_OLL: "Skip",
          });
          return;
        }

        const nextNumber = Number(nextDigits);
        if (!Number.isInteger(nextNumber) || nextNumber < 1 || nextNumber > 57) {
          clearPendingPostSolveTagChord();
          consumePostSolveTagEvent(event);
          return;
        }

        if (nextDigits.length >= 2 || nextNumber >= 6) {
          clearPendingPostSolveTagChord();
          consumePostSolveTagEvent(event);
          applyPostSolveTagBinding({
            Method: "CFOP",
            Alg_OLL: `OLL #${nextNumber}`,
          });
          return;
        }

        armPendingPostSolveTagChord("", nextDigits);
        consumePostSolveTagEvent(event);
        return;
      } else if (pendingPostSolveTagChordRef.current && postSolveTagModifierHeldRef.current) {
        clearPendingPostSolveTagChord();
      }

      const eventBindings = settings.eventKeyBindings || {};
      for (const [eventCode, combo] of Object.entries(eventBindings)) {
        if (!eventMatchesEventBinding(event, combo)) continue;
        event.preventDefault();
        switchToEvent(eventCode);
        return;
      }

      const pageBindings = settings.pageKeyBindings || {};
      if (eventMatchesShortcut(event, pageBindings.home)) {
        event.preventDefault();
        navigate("/");
        return;
      }

      if (eventMatchesShortcut(event, pageBindings.profile)) {
        event.preventDefault();
        navigate("/profile");
        return;
      }

      if (eventMatchesShortcut(event, pageBindings.stats)) {
        event.preventDefault();
        navigate("/stats");
        return;
      }

      if (eventMatchesShortcut(event, pageBindings.social)) {
        event.preventDefault();
        navigate("/social");
        return;
      }

      if (
        pageAllowsPlayerBarToggle &&
        eventMatchesShortcut(event, settings.uiKeyBindings?.playerBar)
      ) {
        event.preventDefault();
        setShowPlayerBar((prev) => !prev);
        return;
      }

      if (eventMatchesShortcut(event, settings.uiKeyBindings?.previousScramble)) {
        event.preventDefault();
        goBackwardScramble();
        return;
      }

      if (eventMatchesShortcut(event, settings.uiKeyBindings?.nextScramble)) {
        event.preventDefault();
        goForwardScramble();
        return;
      }

      if (eventMatchesShortcut(event, settings.solveKeyBindings?.clearPenalty)) {
        event.preventDefault();
        applyPenaltyToLatestSolve("clear");
        return;
      }

      if (eventMatchesShortcut(event, settings.solveKeyBindings?.plus2)) {
        event.preventDefault();
        applyPenaltyToLatestSolve("+2");
        return;
      }

      if (eventMatchesShortcut(event, settings.solveKeyBindings?.dnf)) {
        event.preventDefault();
        applyPenaltyToLatestSolve("DNF");
        return;
      }

      if (eventMatchesShortcut(event, settings.solveKeyBindings?.deleteSolve)) {
        event.preventDefault();
        deleteLatestSolve();
        return;
      }

      if (
        eventMatchesShortcut(event, "Ctrl+Shift+Delete") ||
        eventMatchesShortcut(event, "Ctrl+Shift+Backspace")
      ) {
        event.preventDefault();
        deleteLatestSolve();
        return;
      }

      if (eventMatchesShortcut(event, settings.solveKeyBindings?.undoDelete)) {
        event.preventDefault();
        undoDeletedSolve();
      }
    };

    const handleShortcutKeyUp = (event) => {
      if (!isPostSolveTagModifierEvent(event)) return;
      postSolveTagModifierHeldRef.current = false;
      clearPendingPostSolveTagChord();
      consumePostSolveTagEvent(event);
    };

    window.addEventListener("keydown", handleShortcutKeyDown, true);
    window.addEventListener("keyup", handleShortcutKeyUp, true);
    return () => {
      window.removeEventListener("keydown", handleShortcutKeyDown, true);
      window.removeEventListener("keyup", handleShortcutKeyUp, true);
    };
  }, [
    applyPostSolveTagBinding,
    applyPenaltyToLatestSolve,
    clearPendingPostSolveTagChord,
    deleteLatestSolve,
    goBackwardScramble,
    goForwardScramble,
    undoDeletedSolve,
    location.pathname,
    navigate,
    selectedAverageSolve,
    selectedAverageSolves.length,
    settings.eventKeyBindings,
    settings.pageKeyBindings,
    settings.solveKeyBindings,
    settings.uiKeyBindings,
    shareComposer.isOpen,
    showManualSolveModal,
    showOfflineSolvesModal,
    showSettingsPopup,
    showSignInPopup,
    switchToEvent,
  ]);

  useEffect(
    () => () => {
      postSolveTagModifierHeldRef.current = false;
      if (postSolveTagToastTimeoutRef.current) {
        clearTimeout(postSolveTagToastTimeoutRef.current);
      }
      clearPendingPostSolveTagChord();
    },
    [clearPendingPostSolveTagChord]
  );
  const relaySelectorMarginTop = useMemo(() => {
    const ev = String(displayedSvgEvent || currentEvent || "").toUpperCase();
    if (["555", "666", "777", "MEGAMINX"].includes(ev)) return "88px";
    if (["333", "333OH", "333BLD"].includes(ev)) return "46px";
    if (["444", "SQ1", "CLOCK"].includes(ev)) return "62px";
    return "32px";
  }, [displayedSvgEvent, currentEvent]);

  const activeSharedMeta = useMemo(() => {
    if (!sharedSession) return null;

    const total = getSharedSolveCount(sharedSession);
    const mode = getSharedMode(sharedSession);
    const targetWins = getSharedTargetWins(sharedSession);

    const safeTotal = Math.max(total, 1);
    const solveNumber = Math.min(sharedIndex + 1, safeTotal);
    const currentUserID = user?.UserID || null;

    const opponentID = sharedSession?.opponentID || null;
    const perspective = getSharedPerspective(sharedSession, currentUserID, currentEvent);
    const yourEvents = perspective.yourEvents;
    const theirEvents = perspective.theirEvents;
    const yourFallbackEvent = perspective.yourFallbackEvent;
    const theirFallbackEvent = perspective.theirFallbackEvent;

    const yourPlanLabel = summarizeSharedPlan(yourEvents, yourFallbackEvent);
    const theirPlanLabel = summarizeSharedPlan(theirEvents, theirFallbackEvent);
    const samePlan = String(yourPlanLabel || "") === String(theirPlanLabel || "");

    const opponentLabel = getSharedOpponentLabel(sharedSession, {
      UserID: currentUserID,
    });

    const yourCurrentEvent =
      yourEvents?.[sharedIndex] || yourFallbackEvent || currentEvent;
    const theirCurrentEvent =
      theirEvents?.[sharedIndex] || theirFallbackEvent || currentEvent;

    const roundResults = sharedSession?.roundResults || {};
    const currentRoundResults = roundResults?.[sharedIndex] || {};
    const rows = Array.from({ length: total }, (_, index) => {
      const rowResults = roundResults?.[index] || {};
      const rowParticipants = getSharedRoundParticipants(sharedSession, index, currentUserID);
      const primaryPeer =
        rowParticipants.find((entry) => entry.participantID === opponentID) ||
        rowParticipants[0] ||
        null;

      return {
        index,
        scramble: perspective.yourScrambles?.[index] || sharedSession?.scrambles?.[index] || "",
        event: yourEvents?.[index] || yourFallbackEvent || currentEvent,
        yourTime: Number.isFinite(Number(rowResults?.[currentUserID]?.time))
          ? Number(rowResults[currentUserID].time)
          : null,
        theirTime: Number.isFinite(Number(primaryPeer?.time)) ? Number(primaryPeer.time) : null,
        peers: rowParticipants.map((entry) => ({
          name: getSharedParticipantLabel(sharedSession, entry.participantID, opponentLabel),
          time: entry.time,
          participantID: entry.participantID,
        })),
        complete:
          Number.isFinite(Number(rowResults?.[currentUserID]?.time)) &&
          rowParticipants.length > 0,
      };
    });
    const otherRoundParticipants = getSharedRoundParticipants(
      sharedSession,
      sharedIndex,
      currentUserID
    );
    const primaryOtherParticipant =
      otherRoundParticipants.find((entry) => entry.participantID === opponentID) ||
      otherRoundParticipants[0] ||
      null;
    const otherParticipantsCount = otherRoundParticipants.length;

    const yourCurrentTimeLabel = formatSharedTimeLabel(
      currentRoundResults?.[currentUserID]?.time
    );

    const theirCurrentTimeLabel = formatSharedTimeLabel(
      primaryOtherParticipant?.time
    );

    const resolvedOpponentLabel =
      otherParticipantsCount > 1
        ? `${otherParticipantsCount} others`
        : primaryOtherParticipant?.participantID || opponentLabel;

    const score = computeSharedScore(sharedSession, currentUserID);
    const roundConfig = getSharedRoundConfig(sharedSession);
    const standing = computeHeadToHeadStanding(
      computeSharedRoundWinners(sharedSession, currentUserID),
      roundConfig
    );
    // Set-structured scoring only applies to a genuine 1-1 match.
    const isPairwiseH2H =
      mode === "head_to_head" && !sharedSession?.participantPlans && !!opponentID;

    const tournament = getSharedTournament(sharedSession);
    const tournamentState = tournament ? getTournamentState(sharedSession) : null;
    const tournamentPS = tournament
      ? getTournamentPlayerState(sharedSession, currentUserID)
      : null;
    const tournamentStatusLabel = tournamentPS
      ? {
          solving: "Your match",
          waiting: "Waiting for the bracket",
          eliminated: "Knocked out",
          champion: "Champion 🏆",
          done: "Done",
          spectator: "Spectating",
        }[tournamentPS.status] || ""
      : "";

    const modeLabel = tournament
      ? tournament.format === "roundrobin"
        ? "Round Robin"
        : "Tournament"
      : mode === "head_to_head"
      ? "Head to Head"
      : mode === "casual"
      ? "Casual"
      : "Average";
    const centerLabel = tournament
      ? `${sharedEventLabel(yourFallbackEvent)} · ${tournamentMatchRuleLabel(
          tournament.matchRule,
          tournament.params
        )}`
      : isPairwiseH2H
      ? `${samePlan ? sharedEventLabel(yourFallbackEvent) : "Mixed"} · first to ${
          roundConfig.setCount
        } set${roundConfig.setCount === 1 ? "" : "s"}`
      : mode === "casual"
      ? samePlan
        ? `${sharedEventLabel(yourFallbackEvent)} shared session`
        : "Mixed shared session"
      : samePlan
      ? `${yourPlanLabel} average`
      : "Mixed match";
    const subLabel = tournament
      ? tournamentState?.champion
        ? `Winner: ${tournamentState.champion.name}`
        : tournamentStatusLabel
      : isPairwiseH2H
      ? `Sets ${standing.yourSets}-${standing.theirSets} · set ${standing.yourRoundsThisSet}-${standing.theirRoundsThisSet} (first to ${roundConfig.roundCount})`
      : `Round ${solveNumber}/${safeTotal}`;

    return {
      active: true,
      title: "Shared Session",
      modeLabel,
      opponentLabel: resolvedOpponentLabel,
      yourLabel: "You",
      theirLabel: resolvedOpponentLabel,
      yourPlanLabel,
      theirPlanLabel,
      centerLabel,
      subLabel,
      currentRoundLabel: `Round ${solveNumber}/${safeTotal}`,
      solveNumber,
      total: safeTotal,
      samePlan,
      theirCurrentEventLabel: sharedEventLabel(theirCurrentEvent),
      yourCurrentEventLabel: sharedEventLabel(yourCurrentEvent),
      theirCurrentTimeLabel,
      yourCurrentTimeLabel,
      rows,
      currentIndex: sharedIndex,
      count: total,
      targetWins,
      roundCount: roundConfig.roundCount,
      setCount: roundConfig.setCount,
      mode,
      yourWins: score.yourWins,
      theirWins: score.theirWins,
      yourSets: standing.yourSets,
      theirSets: standing.theirSets,
      matchWinner: standing.matchWinner,
    };
  }, [sharedSession, sharedIndex, user?.UserID, currentEvent]);

  const activeSharedMessage = useMemo(() => {
    if (!sharedSession?.sharedID) return null;

    const creatorScrambles =
      Array.isArray(sharedSession.creatorScrambles) && sharedSession.creatorScrambles.length
        ? sharedSession.creatorScrambles
        : Array.isArray(sharedSession.scrambles)
        ? sharedSession.scrambles
        : [];

    const opponentScrambles =
      Array.isArray(sharedSession.opponentScrambles) && sharedSession.opponentScrambles.length
        ? sharedSession.opponentScrambles
        : Array.isArray(sharedSession.scrambles)
        ? sharedSession.scrambles
        : creatorScrambles;

    const creatorEvents =
      Array.isArray(sharedSession.creatorEvents) && sharedSession.creatorEvents.length
        ? sharedSession.creatorEvents
        : Array.isArray(sharedSession.events)
        ? sharedSession.events
        : creatorScrambles.map(() => sharedSession.creatorEvent || sharedSession.event || "333");

    const opponentEvents =
      Array.isArray(sharedSession.opponentEvents) && sharedSession.opponentEvents.length
        ? sharedSession.opponentEvents
        : Array.isArray(sharedSession.events)
        ? sharedSession.events
        : opponentScrambles.map(
            () => sharedSession.opponentEvent || sharedSession.event || "333"
          );

    const count = Math.max(
      Number(sharedSession.count) || 0,
      creatorScrambles.length,
      opponentScrambles.length
    );

    return {
      id: `${sharedSession.sharedID}-active`,
      sender: sharedSession.creatorID || user?.UserID || "",
      text: `[sharedAoN]${JSON.stringify({
        v: 2,
        mode: getSharedMode(sharedSession),
        type: getSharedMode(sharedSession),
        sharedID: sharedSession.sharedID,
        count,
        targetWins: sharedSession.targetWins || null,
        roundCount: sharedSession.roundCount || null,
        setCount: sharedSession.setCount || null,
        batchSize: sharedSession.batchSize || null,
        isHosted: isHostedSharedSession(sharedSession),
        saveSessionID: getSharedSaveSessionID(sharedSession),
        hostID: sharedSession.hostID || sharedSession.creatorID || user?.UserID || null,
        hostName:
          sharedSession.hostName ||
          sharedSession.creatorName ||
          sharedSession.creatorUsername ||
          null,
        roomCode: sharedSession.roomCode || null,
        creatorID: sharedSession.creatorID || user?.UserID || null,
        creatorEvent: sharedSession.creatorEvent || creatorEvents[0] || sharedSession.event || "333",
        opponentEvent:
          sharedSession.opponentEvent || opponentEvents[0] || sharedSession.event || "333",
        creatorEvents,
        opponentEvents,
        creatorScrambles,
        opponentScrambles,
        participantPlans: sharedSession.participantPlans || null,
        tournament: sharedSession.tournament || null,
      })}`,
    };
  }, [sharedSession, user?.UserID]);

  const activeSharedMessages = useMemo(() => {
    if (!sharedSession?.sharedID) return [];

    return Object.entries(sharedSession.roundResults || {})
      .flatMap(([solveIndex, row]) =>
        Object.entries(row || {}).map(([participantID, result]) => ({
          id: `${sharedSession.sharedID}-${solveIndex}-${participantID}`,
          sender: participantID,
          text: `[sharedUpdate]${sharedSession.sharedID}|${solveIndex}|${result?.time}|${participantID}`,
          createdAt: result?.updatedAt || null,
          timestamp: result?.updatedAt || null,
        }))
      )
      .sort((a, b) => {
        const aTs = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bTs = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
        return aTs - bTs;
      });
  }, [sharedSession]);

  const loadAllCurrentSessionSolves = useCallback(async () => {
    if (practiceMode || !isSignedIn || !user?.UserID) return [];

    try {
      const items = await runDb(
        "Loading full session solves",
        () => getSolvesBySession(user.UserID, currentEvent, currentSession),
        { showStatus: false }
      );

      const normalized = (items || []).map((item) => normalizeSolve(item)).filter(Boolean);
      return assignExplicitSolveIndices(normalized, normalized.length);
    } catch (error) {
      console.warn("Failed to load full session solves:", error);
      return [];
    }
  }, [currentEvent, currentSession, isSignedIn, practiceMode, runDb, user?.UserID]);

  const applyLocalHomeMetricCorrection = useCallback((patch) => {
    const ev = String(currentEvent || "").toUpperCase();
    const sid = String(currentSession || "main");
    if (!ev || !patch || typeof patch !== "object") return;

    setSessionStats((prev) => ({
      ...(prev || {}),
      [ev]: {
        ...(prev?.[ev] || {}),
        [sid]: {
          ...(prev?.[ev]?.[sid] || {}),
          ...patch,
        },
      },
    }));

    setSessionsList((prev) =>
      Array.isArray(prev)
        ? prev.map((session) =>
            String(session?.Event || "").toUpperCase() === ev &&
            String(session?.SessionID || "main") === sid
              ? {
                  ...session,
                  Stats: {
                    ...(session?.Stats || {}),
                    ...patch,
                  },
                }
              : session
          )
        : prev
    );
  }, [currentEvent, currentSession]);

  const refreshCanonicalCurrentSessionStats = useCallback(async () => {
    if (practiceMode || !user?.UserID) return null;

    try {
      const item = await runDb(
        "Refreshing session stats",
        () => recomputeSessionStatsService(user.UserID, currentEvent, currentSession),
        { showStatus: false }
      );

      if (item) {
        applyLocalHomeMetricCorrection(item);
      }

      return item || null;
    } catch (error) {
      console.warn("Failed to refresh canonical current session stats:", error);
      return null;
    }
  }, [
    applyLocalHomeMetricCorrection,
    currentEvent,
    currentSession,
    practiceMode,
    runDb,
    user?.UserID,
  ]);

  // A one-solve window is a single: open the regular solve detail, not the average modal.
  const openAverageSelection = (solves) => {
    const list = Array.isArray(solves) ? solves : [];
    if (list.length === 1) {
      setSelectedAverageSolve({ ...list[0], userID: user?.UserID });
      return;
    }
    setSelectedAverageSolves(list);
  };

  const requestAverageWindow = async (count, startSolveRef, targetAvg, variant = "best") => {
    if (
      !practiceMode &&
      isSignedIn &&
      user?.UserID &&
      startSolveRef &&
      Number.isFinite(Number(count)) &&
      count > 0
    ) {
      try {
        const items = await runDb(
          "Loading best average",
          () =>
            getSolveWindowFromStart(
              user.UserID,
              currentEvent,
              currentSession,
              startSolveRef,
              count
            ),
          { showStatus: false }
        );

        const normalized = (items || []).map((it) => normalizeSolve(it)).filter(Boolean);
        const apiWindowValue = computeWindowMetricValue(normalized, count);
        const exactApiMatch =
          normalized.length === count &&
          typeof apiWindowValue === "number" &&
          Math.round(apiWindowValue) === Math.round(Number(targetAvg));

        if (exactApiMatch) {
          openAverageSelection(normalized);
          return true;
        }
      } catch (err) {
        console.warn("Failed to load best average window from API:", err);
      }
    }

    if (!Number.isFinite(Number(targetAvg))) return false;

    let selected = [];
    for (let i = 0; i <= currentSolves.length - count; i++) {
      const slice = currentSolves.slice(i, i + count);
      const avg = computeWindowMetricValue(slice, count);
      if (typeof avg === "number" && Math.round(avg) === Math.round(Number(targetAvg))) {
        selected = slice;
        break;
      }
    }

    if (selected.length > 0) {
      openAverageSelection(selected);
      return true;
    }

    const fullSessionSolves = await loadAllCurrentSessionSolves();
    const exactWindow = findAverageWindowByValue(fullSessionSolves, count, targetAvg);
    if (exactWindow.length > 0) {
      openAverageSelection(exactWindow);
      return true;
    }

    const fallbackWindow =
      variant === "worst"
        ? findWorstAverageWindow(fullSessionSolves, count)
        : findBestAverageWindow(fullSessionSolves, count);
    if (fallbackWindow.length > 0) {
      const correctedAverage = computeWindowMetricValue(fallbackWindow, count);

      const patch =
        variant === "best" && count === 3
          ? {
              BestMo3Ms: correctedAverage,
              BestMo3StartSolveSK: fallbackWindow[0]?.solveRef || null,
            }
          : variant === "best" && count === 5
          ? {
              BestAo5Ms: correctedAverage,
              BestAo5StartSolveSK: fallbackWindow[0]?.solveRef || null,
            }
          : variant === "best" && count === 12
          ? {
              BestAo12Ms: correctedAverage,
              BestAo12StartSolveSK: fallbackWindow[0]?.solveRef || null,
            }
          : {};

      if (Object.keys(patch).length) {
        applyLocalHomeMetricCorrection(patch);
      }

      await refreshCanonicalCurrentSessionStats();

      openAverageSelection(fallbackWindow);
      return true;
    }

    return false;
  };

  const handleHomeSummarySelect = useCallback(
    async (selection) => {
      if (!selection || selection.value == null) return;
      const isWorst = selection.variant === "worst";

      if (selection.kind === "single") {
        const solveRef =
          currentSessionStatsForEvent?.[
            isWorst ? selection.worstSolveField || selection.solveField : selection.solveField
          ] || null;
        const target = Number(selection.value);
        let solve =
          currentSolves.find(
            (item) => String(item?.solveRef ?? item?.SK ?? "") === String(solveRef)
          ) || null;

        if (!solve && !practiceMode && isSignedIn && user?.UserID && solveRef) {
          try {
            const items = await getSolveWindowFromStart(
              user.UserID,
              currentEvent,
              currentSession,
              solveRef,
              1
            );
            solve = normalizeSolve((items || [])[0]);
          } catch (error) {
            console.warn("Failed to load best single for home summary:", error);
          }
        }

        const solveMatchesTarget =
          solve && Number.isFinite(target)
            ? Math.round(Number(solve?.time ?? solve?.finalTimeMs)) === Math.round(target)
            : !!solve;

        if (!solveMatchesTarget) {
          solve = findSingleByTime(currentSolves, target);
        }

        if (!solve) {
          const fullSessionSolves = await loadAllCurrentSessionSolves();
          solve = findSingleByTime(fullSessionSolves, target);

          if (!solve) {
            solve = isWorst
              ? findWorstSingleSolve(fullSessionSolves)
              : findBestSingleSolve(fullSessionSolves);
          }

          if (solve && !isWorst) {
            applyLocalHomeMetricCorrection({
              BestSingleMs: Number(solve?.time ?? solve?.finalTimeMs) || null,
              BestSingleSolveSK: solve?.solveRef || null,
            });
            await refreshCanonicalCurrentSessionStats();
          }
        }

        if (solve) {
          setSelectedAverageSolve({ ...solve, userID: user?.UserID });
        }
        return;
      }

      const handled = await requestAverageWindow(
        selection.size,
        currentSessionStatsForEvent?.[
          isWorst ? selection.worstStartField || selection.startField : selection.startField
        ] || null,
        selection.value,
        selection.variant
      );

      if (!handled) {
        console.warn(`Unable to open ${selection.label} from home summary.`);
      }
    },
    [
      currentEvent,
      currentSession,
      currentSolves,
      isSignedIn,
      applyLocalHomeMetricCorrection,
      loadAllCurrentSessionSolves,
      normalizeSolve,
      currentSessionStatsForEvent,
      practiceMode,
      refreshCanonicalCurrentSessionStats,
      requestAverageWindow,
      user?.UserID,
    ]
  );

  const cubeModelHistoryOptions = useMemo(() => {
    const scopedKeys = Array.from(
      new Set([String(eventKey || "").trim().toUpperCase(), tagScopeEventKey].filter(Boolean))
    );

    return Array.from(
      new Set(
        [
          ...getCubeCollectionOptionsForEvent(user?.CubeCollection, eventKey),
          ...scopedKeys.flatMap((key) =>
            (Array.isArray(sessions?.[key]) ? sessions[key] : [])
              .map((solve) =>
                String(solve?.tags?.CubeModel || solve?.Tags?.CubeModel || "").trim()
              )
              .filter(Boolean)
          ),
          ...scopedKeys
            .flatMap((key) =>
              Object.values(settings?.tagDefaultsBySession?.[key] || {}).map((selection) =>
                String(selection?.CubeModel || "").trim()
              )
            )
            .filter(Boolean),
          String(currentTags?.CubeModel || "").trim(),
        ].filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
  }, [currentTags?.CubeModel, eventKey, sessions, settings?.tagDefaultsBySession, tagScopeEventKey, user?.CubeCollection]);

  const baseHomeTagOptions = useMemo(
    () => collectTagSelectionOptions([], homeTagConfig, cubeModelHistoryOptions),
    [homeTagConfig, cubeModelHistoryOptions]
  );

  const catalogHomeTagOptions = useMemo(
    () => getTagCatalogOptionsForEvent(tagCatalog, eventKey),
    [tagCatalog, eventKey]
  );

  const mergedHomeTagOptions = useMemo(
    () =>
      Object.fromEntries(
        Object.keys({
          ...baseHomeTagOptions,
          ...catalogHomeTagOptions,
          ...homeDiscoveredTagOptions,
        }).map((field) => [
          field,
          Array.from(
            new Set([
              ...(Array.isArray(baseHomeTagOptions?.[field]) ? baseHomeTagOptions[field] : []),
              ...(Array.isArray(catalogHomeTagOptions?.[field])
                ? catalogHomeTagOptions[field]
                : []),
              ...(Array.isArray(homeDiscoveredTagOptions?.[field])
                ? homeDiscoveredTagOptions[field]
                : []),
            ])
          ).sort((a, b) => a.localeCompare(b)),
        ])
      ),
    [baseHomeTagOptions, catalogHomeTagOptions, homeDiscoveredTagOptions]
  );

  const isHostedRoomActive = !!(sharedSession && isHostedSharedSession(sharedSession));
  const hostedRoomMeta = useMemo(() => {
    if (!isHostedRoomActive || !sharedSession) return null;
    const roomEvent =
      sharedCurrentEvent ||
      sharedSession?.creatorEvent ||
      sharedSession?.event ||
      currentEvent ||
      "333";
    const hostID = String(sharedSession?.hostID || sharedSession?.creatorID || "").trim();
    const currentUserID = String(user?.UserID || "").trim();
    const isHost = !!hostID && hostID === currentUserID;

    return {
      active: true,
      isHost,
      roomCode: sharedSession?.roomCode || null,
      roomName:
        sharedSession?.hostName ||
        sharedSession?.creatorName ||
        sharedSession?.creatorUsername ||
        "Room",
      eventLabel: sharedEventLabel(roomEvent),
      roundLabel: `Round ${Math.min(sharedIndex + 1, Math.max(getSharedSolveCount(sharedSession), 1))}`,
    };
  }, [currentEvent, isHostedRoomActive, sharedCurrentEvent, sharedIndex, sharedSession, user?.UserID]);
  const isSharedHomeView =
    isHomePage && !!(sharedSession && activeSharedMessage && !isHostedSharedSession(sharedSession));
  const dbStatusValue = useMemo(
    () => ({
      dbStatus,
      runDb,
      setDbPhase,
    }),
    [dbStatus, runDb, setDbPhase]
  );
  const statsRouteUser = isViewingSharedStats ? sharedStatsUser : user;
  const statsRouteSessions = isViewingSharedStats ? sharedStatsSessions : sessions;
  const statsRouteSessionStats = isViewingSharedStats ? sharedStatsSessionStats : sessionStats;
  const statsRouteSessionsList = isViewingSharedStats ? sharedStatsSessionsList : sessionsList;
  const statsRouteSetSessions = isViewingSharedStats ? setSharedStatsSessions : setSessions;
  const renderSignedOutScreen = (title) => (
    <div className="Page auth-required-screen">
      <SignInPopup
        onSignIn={handleSignIn}
        onSignUp={handleSignUp}
        inline
        title={title}
      />
    </div>
  );

  const showHomeSidePanel =
    homeLeftOfTimer !== "none" &&
    !(sharedSession && activeSharedMessage && !isHostedSharedSession(sharedSession));

  // Time list or averages beside the timer: the nav icons move into a row above the
  // scramble so the column can use the far left edge.
  const homeNavOnTop = isHomePage && showHomeSidePanel && canFitHomeTopNav;

  // Home time list, rendered below the timer or (layout "vertical") beside it.
  // Average detail (and a solve opened from it). Shared by the home time list
  // and the player bar's time list on every other page.
  const renderAverageDetailModals = () => (
    <>
    {selectedAverageSolves.length > 0 && (
      <AverageDetailModal
        isOpen={selectedAverageSolves.length > 0}
        title={`Average Detail (${selectedAverageSolves.length})`}
        subtitle={`${eventKey === "333" ? "3x3" : eventKey} · ${currentSession}`}
        solves={selectedAverageSolves}
        addPost={addPost}
        saveToProfile={addPostToProfile}
        tagConfig={homeTagConfig}
        tagColors={currentTagColors}
        profileColor={user?.Color || user?.color || "#2EC4B6"}
        userID={practiceMode ? null : user?.UserID}
        setSessions={setSessions}
        sessionsList={sessionsList}
        onClose={() => {
          setSelectedAverageSolves([]);
        }}
        onSolveOpen={(solve) => {
          if (!solve) return;
          setSelectedAverageSolve({ ...solve, userID: user?.UserID });
        }}
      />
    )}

    {selectedAverageSolve && (
      <Detail
        solve={selectedAverageSolve}
        profileColor={user?.Color || user?.color || "#2EC4B6"}
        onClose={() => setSelectedAverageSolve(null)}
        deleteTime={() => {
          const selected = selectedAverageSolve;
          if (!selected) return;

          if (practiceMode) {
            const idx = solvesSourceForDetail.findIndex(
              (s) => s.solveRef === selected.solveRef
            );
            if (idx < 0) return;
            deletePracticeTime(idx);
          } else {
            deleteTime(eventKey, selected.solveRef);
          }
        }}
        addPost={addPost}
        saveToProfile={addPostToProfile}
        applyPenalty={applyPenalty}
        userID={user?.UserID}
        setSessions={setSessions}
        sessionsList={sessionsList}
        tagConfig={homeTagConfig}
        cubeModelOptions={cubeModelHistoryOptions}
        discoveredTagOptions={mergedHomeTagOptions}
        tagColors={currentTagColors}
        onTagColorsChange={(next) => {
          let nextCatalog = tagColorCatalog;

          Object.entries(next || {}).forEach(([field, valueMap]) => {
            Object.entries(valueMap || {}).forEach(([value, color]) => {
              nextCatalog = setTagColorCatalogValue(
                nextCatalog,
                eventKey,
                field,
                value,
                color
              );
            });
          });

          setUser((prev) => ({
            ...(prev || {}),
            TagColorCatalog: nextCatalog,
          }));
          queueTagColorCatalogSave(nextCatalog);
        }}
      />
    )}
    </>
  );

  const renderHomeTimeList = (layout = "default") => (
    <TimeList
      layout={layout}
      user={user}
      applyPenalty={applyPenalty}
      solves={currentSolves}
      sessionBestSingleMs={currentSessionStatsForEvent?.BestSingleMs}
      sessionWorstSingleMs={currentSessionStatsForEvent?.WorstSingleMs}
      horizontalAutoColsBreakpointPx={1200}
      nonRollingAutoColsBreakpointPx={1050}
      compactHorizontalLargeMinWidthPx={880}
      deleteTime={(index) =>
        practiceMode
          ? deletePracticeTime(index)
          : deleteTime(eventKey, index)
      }
      addPost={addPost}
      saveToProfile={addPostToProfile}
      rowsToShow={3}
      onAverageClick={(solveArray) => {
        setSelectedAverageSolves(solveArray);
      }}
      setSessions={setSessions}
      sessionsList={sessionsList}
      currentEvent={currentEvent}
      currentSession={currentSession}
      eventKey={eventKey}
      practiceMode={practiceMode}
      tagConfig={homeTagConfig}
      cubeModelOptions={cubeModelHistoryOptions}
      discoveredTagOptions={mergedHomeTagOptions}
      tagColors={currentTagColors}
      onTagColorsChange={(next) => {
        let nextCatalog = tagColorCatalog;

        Object.entries(next || {}).forEach(([field, valueMap]) => {
          Object.entries(valueMap || {}).forEach(([value, color]) => {
            nextCatalog = setTagColorCatalogValue(
              nextCatalog,
              eventKey,
              field,
              value,
              color
            );
          });
        });

        setUser((prev) => ({
          ...(prev || {}),
          TagColorCatalog: nextCatalog,
        }));
        queueTagColorCatalogSave(nextCatalog);
      }}
      totalSolveCount={
        Number.isFinite(currentSessionTotalSolveCount) &&
        currentSessionTotalSolveCount >= 0
          ? currentSessionTotalSolveCount
          : undefined
      }
    />
  );

  return (
    <DbStatusProvider value={dbStatusValue}>
      <div className={`App ${!isHomePage ? "music-player-mode" : ""}`}>
        {/* Top notices hang from the top edge as a notch over the page, so
            showing one never pushes the timer/scramble down. */}
        <div className="top-notices">
        <OfflineBanner
          isOnline={isOnline}
          pendingCount={offlineQueue.count}
          isSignedIn={isSignedIn}
          onReview={() => {
            if (!isHomePage) navigate("/");
            setShowOfflineSolvesModal(true);
          }}
        />
        <ImportBanner userID={user?.UserID} isSignedIn={isSignedIn} />
        {isSignedIn && !showPostSignUpProfileSetup ? (
          <EmailBanner
            accountEmail={accountEmail}
            onAddEmail={() => {
              setSettingsInitialSection("account");
              setShowSettingsPopup(true);
            }}
          />
        ) : null}
        {location.pathname === "/stats" &&
        isViewingSharedStats &&
        isSignedIn &&
        !sharedStatsLoading &&
        !sharedStatsDeniedReason &&
        sharedStatsUser ? (
          <div className="offline-banner offline-banner--viewing">
            <span className="offline-banner__dot" aria-hidden="true" />
            <span className="offline-banner__text">
              Viewing {sharedStatsUser.Name || sharedStatsUser.UserID}'s shared stats — editing is disabled.
            </span>
            <button
              type="button"
              className="offline-banner__action"
              onClick={() => navigate(`/profile/${statsSharedUserID}`)}
            >
              Back to profile →
            </button>
          </div>
        ) : null}
        </div>
        <div
          className={`navAndPage ${
            isHomePage || !playerBarVisible || playerBarSuppressed ? "fullHeight" : "reducedHeight"
          } ${homeNavOnTop ? "navAndPage--topNav" : ""}`}
        >
          <Navigation
            isSignedIn={isSignedIn}
            handleSettingsClick={() => setShowSettingsPopup(true)}
            user={user}
            dbStatus={dbStatus}
          />

          <div
            className={`main-content ${isHomePage ? "main-content--home" : ""} ${
              isSharedHomeView ? "main-content--shared-home" : ""
            }`}
          >
            <Routes>
            <Route
              path="/"
              element={
                <div className={`home-screen ${isSharedHomeView ? "home-screen--shared" : ""}`}>
                  <div className="scramble-select-container">
                    <div className="left-slot-auth">
                      <Navigation
                        placement="inline"
                        isSignedIn={isSignedIn}
                        handleSettingsClick={() => setShowSettingsPopup(true)}
                        user={user}
                        dbStatus={dbStatus}
                      />
                      <NameTag
                        isSignedIn={isSignedIn}
                        user={user}
                        handleSignIn={handleShowSignInPopup}
                      />
                      {/* Timer portals the Bluetooth connect controls in here. */}
                      <div id="pts-connect-slot" className="home-connect-slot" />
                    </div>

                    <div className="scrambleRelayContainer">
                      <Scramble
                        scramble={displayedScramble}
                        currentEvent={displayedSvgEvent}
                        onScrambleClick={onScrambleClick}
                        onForwardScramble={goForwardScramble}
                        onBackwardScramble={goBackwardScramble}
                        copyFeedback={scrambleCopyFeedback}
                        onAddSolveClick={
                          settings?.showAddSolveButton === false
                            ? undefined
                            : openManualSolveModal
                        }
                        scrambleProgress={scrambleProgress}
                        scrambleProgressTotal={scrambleProgressTotal}
                        scrambleFix={scrambleFix}
                      />

                      {isRelayActive && (
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "center",
                            alignItems: "center",
                            gap: "8px",
                            marginTop: relaySelectorMarginTop,
                            flexWrap: "wrap",
                          }}
                        >
                          {relayLegs.map((ev, idx) => {
                            const done = idx < relayLegTimes.length;
                            const active = idx === relayLegIndex;
                            return (
                              <button
                                key={`${ev}-${idx}`}
                                type="button"
                                onClick={() => setRelayLegIndex(idx)}
                                style={{
                                  background: active ? "#2EC4B6" : "var(--theme-surface-soft)",
                                  color: "white",
                                  border: "none",
                                  borderRadius: "6px",
                                  padding: "6px 10px",
                                  cursor: "pointer",
                                  opacity: done ? 1 : 0.85,
                                  fontWeight: done ? 700 : 500,
                                }}
                              >
                                {ev}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="cube-and-event">
                      <div
                        className="puzzle-hud"
                        onClick={openEventSelector}
                        style={{ cursor: "pointer" }}
                      >
                        {/* Live smart-cube view goes here while a cube is connected (Timer portals it in). */}
                        <div id="pts-smartcube-hud-slot" className="smartcube-hud-slot" />
                        <PuzzleSVG
                          event={displayedSvgEvent}
                          scramble={displayedScramble}
                          isMusicPlayer={!isHomePage}
                          isTimerCube={true}
                          netView={settings?.homePuzzleSvgView === "net"}
                        />
                      </div>

                      <div className="event-hud">
                        <div
                          className="event-hud-inner"
                          style={{
                            position: "relative",
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            width: "100%",
                            gap: "6px",
                            paddingRight: "40px",
                            boxSizing: "border-box",
                          }}
                        >
                          <div
                            className="event-hud-controls"
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              alignItems: "center",
                              gap: "6px",
                              width: "fit-content",
                              marginLeft: "auto",
                            }}
                          >
                            <div
                              className="event-hud-selector-row"
                              style={{
                                display: "flex",
                                alignItems: "center",
                              }}
                            >
                              <EventSelector
                              ref={homeEventSelectorRef}
                              currentEvent={currentEvent}
                              handleEventChange={handleEventChange}
                              currentSession={currentSession}
                              setCurrentSession={setCurrentSession}
                              sessions={sessionsList}
                              customEvents={customEvents}
                              userID={user?.UserID}
                              profileColor={user?.Color || user?.color || "#2EC4B6"}
                              onSessionChange={() => {
                                sharedReturnTargetRef.current = null;
                                setSharedSession(null);
                                setSharedIndex(0);

                                setRelayLegIndex(0);
                                setRelayLegTimes([]);
                                setRelayScrambles([]);
                                setRelayLegs([]);
                              }}
                              onSelectSessionObj={(sessionObj) => {
                                setActiveSessionObj(sessionObj);
                              }}
                            />
                          </div>

                          <div
                            className="event-hud-mode-pills"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "8px",
                              justifyContent: "center",
                              flexWrap: "wrap",
                              userSelect: "none",
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (!practiceMode) startPractice();
                                else requestEndPractice();
                              }}
                              aria-pressed={practiceMode}
                              title={practiceMode ? "End Practice" : "Start Practice"}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "4px",
                                height: "18px",
                                padding: "0px 6px",
                                boxSizing: "border-box",
                                lineHeight: "16px",
                                borderRadius: "6px",
                                border: practiceMode
                                  ? "1px solid rgba(52,199,89,0.55)"
                                  : "1px solid rgba(255,255,255,0.14)",
                                background: practiceMode
                                  ? "rgba(52,199,89,0.18)"
                                  : "rgba(255,255,255,0.05)",
                                color: practiceMode
                                  ? "#34c759"
                                  : "rgba(255,255,255,0.6)",
                                fontSize: "10px",
                                fontWeight: practiceMode ? 700 : 500,
                                letterSpacing: "0.02em",
                                cursor: "pointer",
                                transition: "background 140ms ease, border-color 140ms ease, color 140ms ease",
                              }}
                            >
                              <span
                                style={{
                                  width: "5px",
                                  height: "5px",
                                  borderRadius: "999px",
                                  background: practiceMode
                                    ? "#34c759"
                                    : "rgba(255,255,255,0.3)",
                                  flexShrink: 0,
                                }}
                              />
                              Practice
                            </button>

                            {isSignedIn &&
                            !practiceMode &&
                            !sharedSession &&
                            !isRelayActive &&
                            !liveRoomFollow ? (
                              liveRoomHost?.active ? (
                                <LiveRoomHostPill
                                  roomID={liveRoomHost.roomID}
                                  spectatorCount={liveRoomSpectatorCount}
                                  onStop={stopGoingLive}
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={goLive}
                                  disabled={liveRoomBusy}
                                  title="Broadcast your scrambles to anyone who joins"
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    height: "18px",
                                    padding: "0px 6px",
                                    boxSizing: "border-box",
                                    lineHeight: "16px",
                                    borderRadius: "6px",
                                    border: "1px solid rgba(255,60,60,0.3)",
                                    background: "rgba(255,60,60,0.08)",
                                    color: "rgba(255,130,130,0.85)",
                                    fontSize: "10px",
                                    fontWeight: 500,
                                    letterSpacing: "0.02em",
                                    cursor: liveRoomBusy ? "default" : "pointer",
                                    opacity: liveRoomBusy ? 0.5 : 1,
                                    transition: "background 140ms ease, border-color 140ms ease",
                                  }}
                                >
                                  <span
                                    style={{
                                      width: "5px",
                                      height: "5px",
                                      borderRadius: "999px",
                                      background: "#ff3c3c",
                                      flexShrink: 0,
                                    }}
                                  />
                                  Go Live
                                </button>
                              )
                            ) : null}
                          </div>
                          </div>

                          {liveRoomFollow ? (
                            <div
                              className="home-live-status"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                              style={{ position: "absolute", top: "110px", left: "12px", zIndex: 200 }}
                            >
                              <LiveRoomFollowBar
                                follow={liveRoomFollow}
                                waitingForHost={liveRoomWaitingForHost}
                                currentUserID={user?.UserID}
                                onLeave={leaveLiveRoom}
                                onJumpToLatest={jumpLiveRoomToLatest}
                              />
                            </div>
                          ) : null}

                          <LiveRoomEventPromptModal
                            prompt={liveRoomEventPrompt}
                            onChoice={resolveLiveRoomEventPrompt}
                          />

                          {liveRoomError ? (
                            <div
                              className="home-live-status"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                position: "absolute",
                                top: "110px",
                                left: "12px",
                                zIndex: 200,
                                fontSize: "12px",
                                color: "#ff8080",
                                background: "rgba(0,0,0,0.4)",
                                borderRadius: "8px",
                                padding: "4px 8px",
                                cursor: "pointer",
                              }}
                              onClickCapture={() => setLiveRoomError("")}
                            >
                              {liveRoomError}
                            </div>
                          ) : null}

                          {isSignedIn && (
                            <div
                              className={`home-tag-dock ${
                                isSharedHomeView ? "home-tag-dock--shared" : ""
                              }`}
                              style={{
                                position: "absolute",
                                top: "110px",
                                right: "12px",
                                left: "auto",
                                display: "flex",
                                pointerEvents: "auto",
                                zIndex: 200,
                              }}
                            >
                              <TagBar
                                key={`tagbar-${eventKey}-${currentSession}`}
                                tags={currentTags}
                                eventKey={eventKey}
                                tagColors={currentTagColors}
                                onChange={(next) => {
                                  handleCurrentTagDefaultsChange(next);
                                  rememberTagSelectionValues(next);
                                }}
                                onTagColorsChange={(next) => {
                                  let nextCatalog = tagColorCatalog;

                                  Object.entries(next || {}).forEach(([field, valueMap]) => {
                                    Object.entries(valueMap || {}).forEach(([value, color]) => {
                                      nextCatalog = setTagColorCatalogValue(
                                        nextCatalog,
                                        eventKey,
                                        field,
                                        value,
                                        color
                                      );
                                    });
                                  });

                                  setUser((prev) => ({
                                    ...(prev || {}),
                                    TagColorCatalog: nextCatalog,
                                  }));
                                  queueTagColorCatalogSave(nextCatalog);
                                }}
                                tagConfig={homeTagConfig}
                                cubeModelOptions={cubeModelHistoryOptions}
                                discoveredOptions={mergedHomeTagOptions}
                                profileColor={user?.Color || user?.color || "#2EC4B6"}
                                variant="home"
                                summaryVisibility={currentTagVisibility}
                                onSummaryVisibilityChange={handleCurrentTagVisibilityChange}
                                collapsible
                                hideAutomaticFields={!!settings.hideAutomaticHomeTags}
                                collapseToggleTop={
                                  settings.hideAutomaticHomeTags ? "70px" : "126px"
                                }
                                allowAdditions
                                showFooterAction={showLoadLastSolveTagsButton}
                                footerActionLabel="Load tags from last solve"
                                onFooterAction={loadTagsFromLastSolve}
                              />
                            </div>
                          )}

                          {hostedRoomMeta?.active ? (
                            <div
                              className="home-live-status"
                              style={{
                                position: "absolute",
                                top: "18px",
                                left: "12px",
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                padding: "8px 12px",
                                borderRadius: "999px",
                                background: "rgba(80, 182, 255, 0.14)",
                                border: "1px solid rgba(80, 182, 255, 0.45)",
                                color: "white",
                                zIndex: 220,
                              }}
                            >
                              <span style={{ fontSize: "11px", fontWeight: 900 }}>
                                {hostedRoomMeta.isHost ? "Hosting room" : "Following room"}
                              </span>
                              <span style={{ fontSize: "11px", opacity: 0.82 }}>
                                {hostedRoomMeta.eventLabel}
                              </span>
                              {hostedRoomMeta.roomCode ? (
                                <span style={{ fontSize: "11px", opacity: 0.7 }}>
                                  {hostedRoomMeta.roomCode}
                                </span>
                              ) : null}
                              <button
                                type="button"
                                onClick={openSharedMatch}
                                style={{
                                  border: "none",
                                  borderRadius: "999px",
                                  padding: "4px 10px",
                                  background: "rgba(255,255,255,0.12)",
                                  color: "white",
                                  fontSize: "10px",
                                  fontWeight: 800,
                                  cursor: "pointer",
                                }}
                              >
                                Room
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (hostedRoomMeta.isHost) closeHostedRoom();
                                  else leaveSharedRun();
                                }}
                                style={{
                                  border: "none",
                                  borderRadius: "999px",
                                  padding: "4px 10px",
                                  background: hostedRoomMeta.isHost
                                    ? "rgba(246, 66, 88, 0.9)"
                                    : "rgba(255,255,255,0.12)",
                                  color: "white",
                                  fontSize: "10px",
                                  fontWeight: 800,
                                  cursor: "pointer",
                                }}
                              >
                                {hostedRoomMeta.isHost ? "Stop" : "Leave"}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>

                  <HomeStatsOverlay
                    solves={currentSolves}
                    settings={settings}
                    user={user}
                    overallStats={currentSessionStatsForEvent}
                    onSummarySelect={handleHomeSummarySelect}
                    tagColors={currentTagColors}
                  />

                  <div className="home-timer-row">
                    {showHomeSidePanel ? (
                      <HomeTimerSide mode={homeLeftOfTimer} farLeft={homeNavOnTop}>
                        {homeLeftOfTimer === "averages" ? (
                          <AveragesDisplay
                            vertical
                            currentSolves={currentSolves}
                            overallSessionStats={currentSessionStatsForEvent}
                            setSelectedAverageSolves={openAverageSelection}
                            onRequestBestAverageWindow={requestAverageWindow}
                          />
                        ) : (
                          renderHomeTimeList("vertical")
                        )}
                      </HomeTimerSide>
                    ) : null}

                    <Timer
                      addTime={addSolveWithLiveRoom}
                      activeScramble={displayedScramble}
                      compact={isSharedHomeView}
                      latestSolve={currentSolves[currentSolves.length - 1] || null}
                    />
                  </div>

                  {sharedSession && activeSharedMessage && !isHostedSharedSession(sharedSession) ? (
                    <SharedAverageMessage
                      msg={activeSharedMessage}
                      user={user}
                      messages={activeSharedMessages}
                      onLoadSession={(session, options) => beginSharedSession(session, options)}
                      onLeaveSharedSession={leaveSharedRun}
                      onRequestRefresh={refreshActiveSharedSession}
                      yourColor={user?.Color || user?.color || "#2EC4B6"}
                      theirColor={getSharedOpponentColor(sharedSession)}
                      yourUsername={user?.Username}
                      theirUsername={getSharedOpponentLabel(sharedSession, user)}
                      compactHome={isSharedHomeView}
                      activeSharedID={sharedSession?.sharedID || null}
                      sessionData={sharedSession}
                      showStartAction={false}
                      showRefreshAction={false}
                    />
                  ) : (
                    <div className="home-bottom-stack">
                      {/* Timer portals the smart-cube step bar in here. */}
                      <div
                        id="pts-stepbar-slot"
                        className={`home-stepbar-slot${
                          showHomeSidePanel ? " home-stepbar-slot--float" : ""
                        }`}
                      />
                      {homeLeftOfTimer !== "averages" && showHomeAveragesBelow ? (
                        <AveragesDisplay
                          currentSolves={currentSolves}
                          overallSessionStats={currentSessionStatsForEvent}
                          setSelectedAverageSolves={openAverageSelection}
                          onRequestBestAverageWindow={requestAverageWindow}
                        />
                      ) : null}

                      {homeLeftOfTimer !== "timelist" ? renderHomeTimeList() : null}
                    </div>
                  )}

                  {renderAverageDetailModals()}
                </div>
              }
            />

            <Route
              path="/profile"
              element={
                isSignedIn ? (
                  <Profile
                    user={user}
                    setUser={setUser}
                    deletePost={deletePost}
                    showPlayerBar={showPlayerBar}
                    sessions={sessions}
                    onJoinLiveRoom={joinLiveRoom}
                    liveRoomBusy={liveRoomBusy}
                    liveRoomError={liveRoomError}
                    onOpenSettings={(section = "profile") => {
                      setSettingsInitialSection(section);
                      setShowSettingsPopup(true);
                    }}
                  />
                ) : (
                  renderSignedOutScreen("Profile")
                )
              }
            />

            <Route
              path="/profile/:userID"
              element={
                isSignedIn ? (
                  <Profile
                    user={user}
                    setUser={setUser}
                    deletePost={deletePost}
                    showPlayerBar={showPlayerBar}
                    sessions={sessions}
                    onJoinLiveRoom={joinLiveRoom}
                    liveRoomBusy={liveRoomBusy}
                    liveRoomError={liveRoomError}
                    onOpenSettings={(section = "profile") => {
                      setSettingsInitialSection(section);
                      setShowSettingsPopup(true);
                    }}
                  />
                ) : (
                  renderSignedOutScreen("Profile")
                )
              }
            />

            <Route
              path="/stats"
              element={
                isViewingSharedStats && sharedStatsLoading ? (
                  <div className="Page">
                    <div style={{ padding: "24px" }}>Loading shared stats...</div>
                  </div>
                ) : !isSignedIn && isViewingSharedStats ? (
                  renderSignedOutScreen("Shared Stats")
                ) : isViewingSharedStats && sharedStatsDeniedReason ? (
                  <div className="Page">
                    <div style={{ padding: "24px" }}>{sharedStatsDeniedReason}</div>
                  </div>
                ) : (
                  <Stats
                    sessions={statsRouteSessions}
                    settings={settings}
                    sessionStats={statsRouteSessionStats}
                    sessionsList={statsRouteSessionsList}
                    customEvents={isViewingSharedStats ? undefined : customEvents}
                    tagConfig={tagConfig}
                    tagCatalog={tagCatalog}
                    tagColorCatalog={tagColorCatalog}
                    cubeModelOptions={cubeModelHistoryOptions}
                    statsMutationTick={statsMutationTick}
                    setSessions={statsRouteSetSessions}
                    setUser={isViewingSharedStats ? () => {} : setUser}
                    currentEvent={currentEvent}
                    currentSession={currentSession}
                    user={statsRouteUser}
                    viewerUser={user}
                    readOnly={isViewingSharedStats}
                    deleteTime={
                      isViewingSharedStats
                        ? async () => {}
                        : (eventKeyParam, index) => deleteTime(eventKeyParam, index)
                    }
                    addPost={isViewingSharedStats || !isSignedIn ? null : addPost}
                    saveToProfile={isViewingSharedStats || !isSignedIn ? null : addPostToProfile}
                    saveStatToProfile={isViewingSharedStats || !isSignedIn ? null : saveItemToProfile}
                    onTagColorsChange={
                      isViewingSharedStats
                        ? null
                        : (targetEventKey, next) => {
                            let nextCatalog = tagColorCatalog;

                            Object.entries(next || {}).forEach(([field, valueMap]) => {
                              Object.entries(valueMap || {}).forEach(([value, color]) => {
                                nextCatalog = setTagColorCatalogValue(
                                  nextCatalog,
                                  targetEventKey,
                                  field,
                                  value,
                                  color
                                );
                              });
                            });

                            setUser((prev) => ({
                              ...(prev || {}),
                              TagColorCatalog: nextCatalog,
                            }));
                            queueTagColorCatalogSave(nextCatalog);
                          }
                    }
                    onTagsUsed={isViewingSharedStats ? null : rememberTagValues}
                    onSettingsContextChange={setStatsSettingsContext}
                    recomputeRequest={isViewingSharedStats || !isSignedIn ? 0 : statsRecomputeRequest}
                    importRequest={isViewingSharedStats || !isSignedIn ? 0 : statsImportRequest}
                    exportRequest={isViewingSharedStats || !isSignedIn ? 0 : statsExportRequest}
                    forceShowImportModal={isViewingSharedStats || !isSignedIn ? false : showStatsImportModal}
                    forceShowExportModal={isViewingSharedStats || !isSignedIn ? false : showStatsExportModal}
                    onImportModalOpenHandled={() => setShowStatsImportModal(false)}
                    onExportModalOpenHandled={() => setShowStatsExportModal(false)}
                    onSessionsListRefresh={isViewingSharedStats ? null : setSessionsList}
                    onOverallStatsRecomputed={
                      isViewingSharedStats
                        ? null
                        : ({ scope, event, sessionID, item }) => {
                            const ev = String(event || "").toUpperCase();
                            if (!ev || !item || typeof item !== "object") return;

                            if (scope === "session") {
                              const sid = String(sessionID || "main");
                              setSessionStats((prev) => ({
                                ...(prev || {}),
                                [ev]: {
                                  ...(prev?.[ev] || {}),
                                  [sid]: item,
                                },
                              }));

                              setSessionsList((prev) =>
                                Array.isArray(prev)
                                  ? prev.map((session) =>
                                      String(session?.Event || "").toUpperCase() === ev &&
                                      String(session?.SessionID || "main") === sid
                                        ? {
                                            ...session,
                                            Stats: item,
                                          }
                                        : session
                                    )
                                  : prev
                              );
                            }
                          }
                    }
                  />
                )
              }
            />

            <Route
              path="/competition/:competitionID"
              element={
                isSignedIn ? (
                  <CompetitionPage user={user} accentColor={user?.Color || user?.color || "#2EC4B6"} />
                ) : (
                  renderSignedOutScreen("Competition")
                )
              }
            />

            <Route
              path="/social"
              element={
                isSignedIn ? (
                  <Social
                    user={user}
                    addPost={addPost}
                    deletePost={deletePost}
                    beginSharedSession={beginSharedSession}
                    updateSharedSession={setSharedSession}
                    mergeSharedSession={mergeSharedSession}
                    refreshTick={socialRefreshTick}
                    sharedSession={sharedSession}
                    leaveSharedRun={leaveSharedRun}
                    currentEvent={currentEvent}
                  />
                ) : (
                  renderSignedOutScreen("Social")
                )
              }
            />

            <Route
              path="/search"
              element={
                isSignedIn ? (
                  <SearchPage
                    setUser={setUser}
                    onOpenSettings={(section) => {
                      setSettingsInitialSection(section);
                      setShowSettingsPopup(true);
                    }}
                  />
                ) : (
                  renderSignedOutScreen("Search")
                )
              }
            />
            <Route
              path="/groups/:groupID"
              element={isSignedIn ? <GroupPage setUser={setUser} /> : renderSignedOutScreen("Groups")}
            />
            <Route
              path="/groups/:groupID/compete/:compID"
              element={
                isSignedIn ? (
                  <GroupCompPage user={user} onSolveSaved={handleGroupCompSolve} />
                ) : (
                  renderSignedOutScreen("Groups")
                )
              }
            />

            <Route path="/privacy" element={<PrivacyPage />} />
            {isAdmin ? <Route path="/admin" element={<AdminMetricsPage />} /> : null}
            <Route path="/terms" element={<TermsPage />} />
            <Route
              path="/verify-email"
              element={
                <VerifyEmailPage
                  onVerified={(res) => {
                    if (isSignedIn) {
                      handleAccountEmailChanged({ email: res?.email || null, emailVerified: true });
                    }
                  }}
                />
              }
            />
            <Route
              path="/reset-password"
              element={
                <ResetPasswordPage
                  onRequestSignIn={() => {
                    navigate("/");
                    if (!isSignedIn) handleShowSignInPopup();
                  }}
                />
              }
            />
          </Routes>
        </div>
      </div>

      {!isHomePage && !hidePlayerBarSignedOut && !playerBarSuppressed && playerBarVisible && (
        <PlayerBar
          isSignedIn={isSignedIn}
          onAverageClick={(solveArray) => setSelectedAverageSolves(solveArray)}
          sessions={sessions}
          currentEvent={currentEvent}
          currentSession={currentSession}
          currentTags={currentTags}
          currentTagColors={currentTagColors}
          currentTagVisibility={currentTagVisibility}
          tagConfig={homeTagConfig}
          onTagsChange={(next) => {
            handleCurrentTagDefaultsChange(next);
            rememberTagSelectionValues(next);
          }}
          onTagVisibilityChange={handleCurrentTagVisibilityChange}
          onTagColorsChange={(next) => {
            let nextCatalog = tagColorCatalog;

            Object.entries(next || {}).forEach(([field, valueMap]) => {
              Object.entries(valueMap || {}).forEach(([value, color]) => {
                nextCatalog = setTagColorCatalogValue(
                  nextCatalog,
                  eventKey,
                  field,
                  value,
                  color
                );
              });
            });

            setUser((prev) => ({
              ...(prev || {}),
              TagColorCatalog: nextCatalog,
            }));
            queueTagColorCatalogSave(nextCatalog);
          }}
          cubeModelOptions={cubeModelHistoryOptions}
          discoveredTagOptions={mergedHomeTagOptions}
          setCurrentSession={setCurrentSession}
          sharedSession={sharedSession}
          sharedAverageMeta={isHostedRoomActive ? null : activeSharedMeta}
          sessionsList={sessionsList}
          customEvents={customEvents}
          handleEventChange={handleEventChange}
          deleteTime={deleteTime}
          addTime={addSolveWithLiveRoom}
          scramble={displayedScramble}
          onScrambleClick={onScrambleClick}
          goForwardScramble={goForwardScramble}
          goBackwardScramble={goBackwardScramble}
          hostedRoomMeta={hostedRoomMeta}
          addPost={addPost}
          user={user}
          applyPenalty={applyPenalty}
          onRefreshSharedAverage={refreshActiveSharedSession}
          onLeaveSharedSession={leaveSharedRun}
          onCloseHostedRoom={closeHostedRoom}
          practiceMode={practiceMode}
          liveMode={liveRoomHost?.active ? "host" : liveRoomFollow ? "follow" : null}
          onSessionChange={() => {
            sharedReturnTargetRef.current = null;
            setSharedSession(null);
            setSharedIndex(0);
            setRelayLegIndex(0);
            setRelayLegTimes([]);
            setRelayScrambles([]);
            setRelayLegs([]);
          }}
          onSelectSessionObj={(sessionObj) => {
            setActiveSessionObj(sessionObj);
          }}
          onHide={() => setPlayerBarVisible(false)}
        />
      )}

      {/* Home renders these inside its own route; elsewhere the player bar opens them */}
      {!isHomePage && renderAverageDetailModals()}

      {!isHomePage && !hidePlayerBarSignedOut && !playerBarSuppressed && !playerBarVisible && (
        <div className="toggle-bar" style={{ bottom: "12px" }}>
          <button
            className="toggle-button"
            onClick={() => setPlayerBarVisible(true)}
            aria-label="Show player bar"
            title="Show player bar"
          >
            <span className="toggle-button-glyph" aria-hidden="true">&#x25B2;</span>
          </button>
        </div>
      )}

      {showSignInPopup && (
        <SignInPopup
          onSignIn={handleSignIn}
          onSignUp={handleSignUp}
          onClose={handleCloseSignInPopup}
        />
      )}

      <ProfileSetupModal
        open={showPostSignUpProfileSetup}
        userID={user?.UserID}
        initialValues={{
          name: user?.Name || user?.UserID || "",
          color: user?.Color || user?.color || "#0E171D",
          profileEvent: user?.ProfileEvent || user?.profileEvent || "333",
          profileScramble: user?.ProfileScramble || user?.profileScramble || "",
        }}
        onGenerateScramble={generateScrambleForEvent}
        onSave={handleCompletePostSignUpProfileSetup}
        onClose={handleClosePostSignUpProfileSetup}
      />

      {showSettingsPopup && (
        <Settings
          userID={user?.UserID}
          accountEmail={accountEmail}
          onAccountEmailChanged={handleAccountEmailChanged}
          initialSection={settingsInitialSection}
          isAdmin={isAdmin}
          onOpenAdmin={() => {
            setShowSettingsPopup(false);
            setSettingsInitialSection("");
            navigate("/admin");
          }}
          onClose={() => {
            setShowSettingsPopup(false);
            setSettingsInitialSection("");
          }}
          onSignOut={handleSignOut}
          statsContext={statsSettingsContext}
          onStatsRecompute={() => {
            setStatsRecomputeRequest((prev) => prev + 1);
          }}
          onStatsImport={() => {
            setShowSettingsPopup(false);
            if (location.pathname !== "/stats") navigate("/stats");
            setStatsImportRequest((prev) => prev + 1);
            setShowStatsImportModal(true);
          }}
          onStatsExport={() => {
            setShowSettingsPopup(false);
            if (location.pathname !== "/stats") navigate("/stats");
            setStatsExportRequest((prev) => prev + 1);
            setShowStatsExportModal(true);
          }}
          onProfileUpdate={(fresh) => {
            setUser((prev) => ({ ...prev, ...fresh }));
            if (fresh?.Settings && typeof fresh.Settings === "object") {
              skipNextSettingsAutosaveRef.current = true;
              setAllSettings(fresh.Settings);
              lastSavedSettingsJsonRef.current = JSON.stringify(fresh.Settings);
            }
            setTagConfig(normalizeTagConfig(fresh?.TagConfig));
          }}
          onSessionsRefresh={(items) => {
            if (Array.isArray(items)) setSessionsList(items);
          }}
        />
      )}

      {showPracticeExit && (
        <PracticeSaveModal
          solves={practiceSolves}
          sessionOptions={(sessionsList || [])
            .filter(
              (s) =>
                String(s.Event || "").toUpperCase() ===
                String(currentEvent || "").toUpperCase()
            )
            .map((s) => ({ id: s.SessionID, name: s.SessionName || s.SessionID }))}
          targetSession={practiceSaveTargetSession}
          onTargetSessionChange={setPracticeSaveTargetSession}
          onSave={savePracticeToSession}
          onDiscard={discardPractice}
          onCancel={() => setShowPracticeExit(false)}
        />
      )}

      {showOfflineSolvesModal && isSignedIn && user?.UserID && (
        <OfflineSolvesModal
          userID={user.UserID}
          isOnline={isOnline}
          sessionsList={sessionsList}
          customEvents={customEvents}
          profileColor={user?.Color || user?.color || "#2EC4B6"}
          onClose={closeOfflineSolvesModal}
          onSolveSynced={handleOfflineSolveSynced}
          onSolveRemoved={handleOfflineSolveRemoved}
        />
      )}

      {showManualSolveModal && (
        <div
          className="manualSolvePopup"
          onClick={(event) => {
            if (event.target.className === "manualSolvePopup") {
              closeManualSolveModal();
            }
          }}
        >
          <div className="manualSolvePopupContent">
            <span className="closePopup" onClick={closeManualSolveModal}>
              x
            </span>
            <h2>Add Solve</h2>
            <p className="manualSolvePopupSubtext">
              Save a solve to the current event and session with just a time, or add a scramble too.
              Or enter a scramble and load it into the timer as your next solve.
            </p>

            <label className="manualSolveFieldLabel" htmlFor="manual-solve-time">
              Time
            </label>
            <input
              id="manual-solve-time"
              className="manualSolveInput"
              type="text"
              placeholder="12.34 or 1:02.45"
              value={manualSolveTime}
              onChange={(event) => setManualSolveTime(event.target.value)}
              disabled={manualSolveSaving}
              autoFocus
            />

            <label className="manualSolveFieldLabel" htmlFor="manual-solve-scramble">
              Scramble
            </label>
            <textarea
              id="manual-solve-scramble"
              className="manualSolveTextarea"
              placeholder="Optional"
              value={manualSolveScramble}
              onChange={(event) => setManualSolveScramble(event.target.value)}
              disabled={manualSolveSaving}
            />

            {manualSolveError ? (
              <div className="manualSolveError">{manualSolveError}</div>
            ) : null}

            <div className="manualSolveActions">
              <button type="button" onClick={closeManualSolveModal} disabled={manualSolveSaving}>
                Cancel
              </button>
              <button
                type="button"
                onClick={loadManualScrambleIntoTimer}
                disabled={
                  manualSolveSaving ||
                  !canLoadCustomScramble ||
                  !String(manualSolveScramble || "").trim()
                }
                title={
                  canLoadCustomScramble
                    ? "Load this scramble into the timer as the next solve"
                    : "Not available during a shared session, live room or relay"
                }
              >
                Load Scramble
              </button>
              <button
                type="button"
                className="manualSolvePrimary"
                onClick={submitManualSolve}
                disabled={manualSolveSaving}
              >
                {manualSolveSaving ? "Saving..." : "Save Solve"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteUndoState && showDeleteUndoToast && (
        <div className="deleteUndoToast" role="status" aria-live="polite">
          <div className="deleteUndoToastText">Solve deleted.</div>
          <button type="button" className="deleteUndoToastAction" onClick={undoDeletedSolve}>
            Undo
          </button>
          <button
            type="button"
            className="deleteUndoToastDismiss"
            onClick={() => setShowDeleteUndoToast(false)}
            aria-label="Dismiss undo message"
          >
            x
          </button>
        </div>
      )}

      {methodPrompt && (
        <div className="deleteUndoToast methodPromptToast" role="status" aria-live="polite">
          <div className="deleteUndoToastText">
            Looked like {methodPrompt.detected}, tagged {methodPrompt.tagged}.
          </div>
          <button
            type="button"
            className="deleteUndoToastAction"
            onClick={() => answerMethodPrompt(methodPrompt)}
            title={`Tag this solve ${methodPrompt.detected}`}
          >
            Tag {methodPrompt.detected}
          </button>
          <button
            type="button"
            className="deleteUndoToastAction"
            onClick={() => answerMethodPrompt(methodPrompt, { forNextSolves: true })}
            title={`Tag this solve ${methodPrompt.detected} and keep ${methodPrompt.detected} selected for the next solves`}
          >
            Switch to {methodPrompt.detected}
          </button>
          <button
            type="button"
            className="deleteUndoToastDismiss"
            onClick={() => setMethodPrompt(null)}
            aria-label={`Keep ${methodPrompt.tagged}`}
            title={`Keep ${methodPrompt.tagged}`}
          >
            x
          </button>
        </div>
      )}

      {cubeModelPrompt && (() => {
        const p = cubeModelPrompt;
        const cubeName = p.info?.name || p.info?.label || "Smart cube";
        if (p.mode === "switch") {
          return (
            <div className="deleteUndoToast methodPromptToast" role="status" aria-live="polite">
              <div className="deleteUndoToastText">
                {cubeName} is your {p.remembered}
                {p.current ? `, tagged ${p.current}.` : "."}
              </div>
              <button
                type="button"
                className="deleteUndoToastAction"
                onClick={() => answerCubeModelPrompt(p.remembered)}
                title={`Tag the next solves ${p.remembered}`}
              >
                Switch to {p.remembered}
              </button>
              <button
                type="button"
                className="deleteUndoToastAction"
                onClick={() => {
                  setCubeModelPromptNew("");
                  setCubeModelPrompt({ ...p, mode: "pick" });
                }}
                title={`${cubeName} isn't your ${p.remembered}: pick which cube it is`}
              >
                Different cube
              </button>
              <button
                type="button"
                className="deleteUndoToastDismiss"
                onClick={() => setCubeModelPrompt(null)}
                aria-label={p.current ? `Keep ${p.current}` : "Dismiss"}
                title={p.current ? `Keep ${p.current}` : "Dismiss"}
              >
                x
              </button>
            </div>
          );
        }
        const options = Array.from(
          new Set(
            [
              p.current,
              ...(mergedHomeTagOptions?.CubeModel || []),
              ...cubeModelHistoryOptions,
            ]
              .map((o) => String(o || "").trim())
              .filter(Boolean)
          )
        ).sort((a, b) => a.localeCompare(b));
        const newModel = cubeModelPromptNew.trim();
        return (
          <form
            className="deleteUndoToast cubeModelPromptToast"
            role="dialog"
            aria-label="Which cube is this?"
            onSubmit={(e) => {
              e.preventDefault();
              if (newModel) answerCubeModelPrompt(newModel);
            }}
          >
            <div className="cubeModelPromptHeader">
              <div className="deleteUndoToastText">Which cube is {cubeName}?</div>
              <button
                type="button"
                className="tagHomeClose"
                onClick={() => setCubeModelPrompt(null)}
                aria-label="Not now"
                title="Not now (asks again next time it connects)"
              >
                x
              </button>
            </div>
            {options.length > 0 && (
              <div className="tagEditorOptions cubeModelPromptOptions">
                {options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`tagEditorOption ${option === p.current ? "is-active" : ""}`}
                    style={getTagChipStyle(
                      "CubeModel",
                      option,
                      currentTagColors,
                      user?.Color || user?.color || "#2EC4B6"
                    )}
                    onClick={() => answerCubeModelPrompt(option)}
                    title={`Tag the next solves ${option} and remember it for ${cubeName}`}
                  >
                    <span className="tagHomeChipIconWrap" aria-hidden="true">
                      <img src={tagBadge} alt="" className="tagHomeChipIcon" />
                    </span>
                    <span className="tagHomeChipText">
                      <span className="tagHomeChipValue">{option}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="tagEditorInputRow">
              <input
                type="text"
                className="tagEditorInput"
                value={cubeModelPromptNew}
                onChange={(e) => setCubeModelPromptNew(e.target.value)}
                placeholder="New cube, e.g. GAN 12 UI"
                aria-label="New cube model"
              />
              <button type="submit" className="tagEditorAddBtn" disabled={!newModel}>
                Apply
              </button>
            </div>
          </form>
        );
      })()}

      {postSolveTagToast && (
        <div className="deleteUndoToast" role="status" aria-live="polite">
          <div className="deleteUndoToastText">{postSolveTagToast}</div>
          <button
            type="button"
            className="deleteUndoToastDismiss"
            onClick={() => setPostSolveTagToast("")}
            aria-label="Dismiss tag message"
          >
            x
          </button>
        </div>
      )}

      <SharePostModal
        isOpen={shareComposer.isOpen}
        post={shareComposer.post}
        profileColor={user?.Color || user?.color || "#2EC4B6"}
        caption={shareComposer.caption}
        targetType={shareComposer.targetType}
        onTargetTypeChange={(targetType) =>
          setShareComposer((prev) => ({
            ...prev,
            targetType,
            error: "",
          }))
        }
        availableConversations={shareComposer.availableConversations}
        selectedConversationID={shareComposer.selectedConversationID}
        onSelectedConversationChange={(selectedConversationID) =>
          setShareComposer((prev) => ({
            ...prev,
            selectedConversationID,
            error: "",
          }))
        }
        availableGroups={shareComposer.availableGroups}
        groupsStatus={shareComposer.groupsStatus}
        selectedGroupID={shareComposer.selectedGroupID}
        onSelectedGroupChange={(selectedGroupID) =>
          setShareComposer((prev) => ({ ...prev, selectedGroupID, error: "" }))
        }
        onCaptionChange={(caption) =>
          setShareComposer((prev) => ({
            ...prev,
            caption,
            error: "",
          }))
        }
        onCancel={() => closeShareComposer(false)}
        onConfirm={handleConfirmShareComposer}
        isSubmitting={shareComposer.isSubmitting}
        isLoadingDestinations={shareComposer.isLoadingDestinations}
        error={shareComposer.error}
      />
      <SaveToProfileModal
        isOpen={profileSavePicker.isOpen}
        lists={normalizeStatLists(user?.StatLists)}
        initialSelectedIDs={lastProfileSaveListIDsRef.current}
        onCancel={() => closeProfileSavePicker()}
        onConfirm={handleConfirmProfileSave}
        isSubmitting={profileSavePicker.isSubmitting}
        error={profileSavePicker.error}
      />
      </div>
    </DbStatusProvider>
  );
}

export default App;
