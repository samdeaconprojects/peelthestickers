import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import "./Profile.css";
import { useDbStatus } from "../../contexts/DbStatusContext";
import { useSettings } from "../../contexts/SettingsContext";
import Post from "./Post";
import PostDetail from "./PostDetail";
import StatSharePost from "./StatSharePost";
import ProfileHeader from "./ProfileHeader";
import NameTag from "./NameTag";
import ProfileGroups from "../Groups/ProfileGroups";
import LineChart from "../Stats/LineChart";
import EventCountPieChart from "../Stats/EventCountPieChart";
import BarChart from "../Stats/BarChart";
import TimeTable from "../Stats/TimeTable";
import PercentBar from "../Stats/PercentBar";
import StatsSummary from "../Stats/StatsSummary";
import AllEventsTimeMatrix from "../Stats/AllEventsTimeMatrix";
import { calculateAverage } from "../TimeList/TimeUtils";
import { EVENT_KEYBINDING_LABELS } from "../../utils/keybindings";
import { getProfileChartStyle } from "../../utils/profileChartStyle";
import { getStatsContainerVars } from "../../utils/statsContainerVars";
import {
  TILE_TAG_AUTO,
  TILE_TAG_NONE,
  getTileTagSlotOptions,
  normalizeTileTagSlots,
} from "../../utils/profileTileTags";
import { getProfileEventScramble } from "../../utils/profileEventSolves";
import {
  MAX_STAT_LISTS,
  MAX_STAT_LIST_NAME_LENGTH,
  PROFILE_MAIN_LIST_ID,
  SAVED_STATS_LIST_ID,
  cleanStatListName,
  createStatList,
  normalizeStatLists,
  serializeStatLists,
} from "../../utils/profileStatLists";
import { getPosts } from "../../services/getPosts";
import { getUser } from "../../services/getUser";
import { updateUser } from "../../services/updateUser";
import { followUser, unfollowUser } from "../../services/follow";
import { addPostComment } from "../../services/addPostComment";
import { getSessions } from "../../services/getSessions";
import {
  getLastNSolvesByEvent,
  getLastNSolvesBySession,
  getSolvesBySession,
} from "../../services/getSolvesBySession";

const PROFILE_SOLVE_QUERY_LIMIT = 200;

const withAlpha = (hex, alpha = 0.12) => {
  if (!hex) return `rgba(255,255,255,${alpha})`;
  let h = String(hex).replace('#', '').trim();
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (h.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const isInteractiveFeedTarget = (target) =>
  !!target?.closest?.(
    "button, input, select, textarea, a, .statsToggleBtn, .statsMiniBtn, .chartScaleInput, .lineChartDot, [data-interactive='solve-point'], svg .timeLineSegment, .timeLineSegment"
  );

function formatLineChartEventLabel(eventValue) {
  const eventKey = String(eventValue || "").toUpperCase();
  return EVENT_KEYBINDING_LABELS[eventKey] || String(eventValue || "Stats");
}

function formatLineChartSessionLabel(sessionValue) {
  const normalized = String(sessionValue || "").trim();
  if (!normalized) return "";
  if (normalized.toLowerCase() === "all") return "All Sessions";
  return normalized;
}

function buildLineChartTitle(title, eventValue, sessionValue) {
  if (String(title || "").trim()) return title;
  const eventText = formatLineChartEventLabel(eventValue);
  const sessionText = formatLineChartSessionLabel(sessionValue);
  return sessionText ? `${eventText} · ${sessionText}` : eventText;
}

function normalizeSolve(item, fallbackIndex = null) {
  if (!item) return null;

  const created =
    item.CreatedAt ||
    (typeof item.SK === "string" && item.SK.startsWith("SOLVE#")
      ? item.SK.slice(6)
      : null);

  const isDNF = item?.IsDNF === true || item?.Penalty === "DNF";
  const rawTimeMs = Number.isFinite(item?.RawTimeMs) ? item.RawTimeMs : null;
  const finalTimeMs = isDNF
    ? null
    : Number.isFinite(item?.FinalTimeMs)
      ? item.FinalTimeMs
      : rawTimeMs;

  return {
    solveRef: item?.SK || null,
    fullIndex: Number.isFinite(Number(item?.fullIndex))
      ? Number(item.fullIndex)
      : Number.isFinite(Number(fallbackIndex))
        ? Number(fallbackIndex)
        : null,
    time: isDNF ? Number.MAX_SAFE_INTEGER : finalTimeMs,
    rawTime: rawTimeMs,
    originalTime: rawTimeMs,
    scramble: item?.Scramble || "",
    event: item?.Event || "",
    penalty: item?.Penalty ?? null,
    note: item?.Note || "",
    datetime: created,
    tags: item?.Tags || {},
  };
}

function aggregateProfileStats(statsMap = {}) {
  let solveCountTotal = 0;
  let solveCountIncluded = 0;
  let dnfCount = 0;
  let plus2Count = 0;
  let sumFinalTimeMs = 0;
  let bestSingleMs = null;

  for (const stats of Object.values(statsMap || {})) {
    if (!stats || typeof stats !== "object") continue;
    solveCountTotal += Number(stats.SolveCountTotal || 0);
    solveCountIncluded += Number(stats.SolveCountIncluded || 0);
    dnfCount += Number(stats.DNFCount || 0);
    plus2Count += Number(stats.Plus2Count || 0);
    sumFinalTimeMs += Number(stats.SumFinalTimeMs || 0);

    // null means no best yet; Number(null) would be 0 and win every Math.min.
    const single = stats.BestSingleMs == null ? NaN : Number(stats.BestSingleMs);
    if (Number.isFinite(single) && single > 0) {
      bestSingleMs = bestSingleMs == null ? single : Math.min(bestSingleMs, single);
    }
  }

  return {
    SolveCountTotal: solveCountTotal,
    SolveCountIncluded: solveCountIncluded,
    DNFCount: dnfCount,
    Plus2Count: plus2Count,
    SumFinalTimeMs: sumFinalTimeMs,
    MeanMs: solveCountIncluded > 0 ? Math.round(sumFinalTimeMs / solveCountIncluded) : null,
    BestSingleMs: bestSingleMs,
  };
}

function buildAllEventsBreakdown(statsByEvent = {}) {
  return Object.entries(statsByEvent)
    .map(([event, sessionMap]) => ({
      event,
      stats: aggregateProfileStats(sessionMap || {}),
    }))
    .filter((entry) => Number(entry?.stats?.SolveCountTotal || 0) > 0)
    .sort((a, b) => {
      const aCount = Number(a?.stats?.SolveCountTotal || 0);
      const bCount = Number(b?.stats?.SolveCountTotal || 0);
      return bCount - aCount || String(a.event).localeCompare(String(b.event));
    });
}

function getPostTimestamp(post) {
  const raw =
    post?.DateTime ||
    post?.date ||
    post?.CreatedAt ||
    (typeof post?.SK === "string" && post.SK.startsWith("POST#") ? post.SK.slice(5) : null) ||
    null;
  const ts = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(ts) ? ts : 0;
}

const DEFAULT_VISIBLE_STATS = [
  { chart: "statsSummary", scope: "all-events", viewMode: "standard" },
  { chart: "lineChart", event: "333", session: "all" },
  { chart: "pieChart" },
];

const DEFAULT_STAT_EVENT = "333";

// Event bests list (the all-events time matrix) shown on the profile Stats tab.
function normalizeEventMatrixConfig(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  return {
    show: value.show !== false,
    orientation: value.orientation === "horizontal" ? "horizontal" : "vertical",
  };
}

const PROFILE_TIME_MATRIX_ORDER = [
  "222",
  "333",
  "444",
  "555",
  "666",
  "777",
  "333OH",
  "CLOCK",
  "MEGAMINX",
  "PYRAMINX",
  "SKEWB",
  "SQ1",
  "FTO",
  "333BLD",
  "444BLD",
  "555BLD",
  "333MULTIBLD",
  "333FEW",
];
const PROFILE_TIME_MATRIX_ORDER_INDEX = new Map(
  PROFILE_TIME_MATRIX_ORDER.map((event, index) => [event, index])
);

function chartNeedsEventSession(item) {
  return item && item.chart !== "pieChart" && item.chart !== "statsSummary" && item.scope !== "all-events";
}

function chartNeedsSummaryEvent(item) {
  return item && item.chart === "statsSummary";
}

function createStatConfig(type, fallbackEvent = DEFAULT_STAT_EVENT) {
  switch (type) {
    case "statsSummary":
      return { chart: "statsSummary", scope: "all-events", event: fallbackEvent, session: "all", viewMode: "standard" };
    case "lineChart":
      return { chart: "lineChart", event: fallbackEvent, session: "all", viewMode: "standard" };
    case "percentBar":
      return { chart: "percentBar", event: fallbackEvent, session: "all" };
    case "pieChart":
      return { chart: "pieChart" };
    case "barChart":
      return { chart: "barChart", event: fallbackEvent, session: "all" };
    case "timeTable":
      return { chart: "timeTable", event: fallbackEvent, session: "all" };
    default:
      return { chart: "lineChart", event: fallbackEvent, session: "all", viewMode: "standard" };
  }
}

function isSavedSolveCard(item) {
  return item?.chart === "solveCard";
}

function isSavedAverageCard(item) {
  return item?.chart === "averageCard";
}

function isSavedProfileCard(item) {
  return isSavedSolveCard(item) || isSavedAverageCard(item);
}

function finiteMetric(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function aggregateProfileMatrixStats(sessionMap = {}, { mainOnly = false } = {}) {
  let solveCount = 0;
  let singleBest = null;
  let singleWorst = null;
  let ao5Best = null;
  let ao5Worst = null;
  let ao12Best = null;
  let ao12Worst = null;
  const refs = {
    singleBest: null,
    singleWorst: null,
    ao5Best: null,
    ao5Worst: null,
    ao12Best: null,
    ao12Worst: null,
  };
  const entries = mainOnly
    ? Object.entries(sessionMap || {}).filter(([sessionID]) => String(sessionID || "main") === "main")
    : Object.entries(sessionMap || {});

  for (const [, stats] of entries) {
    if (!stats || typeof stats !== "object") continue;
    solveCount += Number(stats.SolveCountTotal || 0);

    const nextSingleBest = finiteMetric(stats.BestSingleMs);
    const nextSingleWorst = finiteMetric(stats.WorstSingleMs);
    const nextAo5Best = finiteMetric(stats.BestAo5Ms);
    const nextAo5Worst = finiteMetric(stats.WorstAo5Ms);
    const nextAo12Best = finiteMetric(stats.BestAo12Ms);
    const nextAo12Worst = finiteMetric(stats.WorstAo12Ms);

    if (nextSingleBest != null && (singleBest == null || nextSingleBest < singleBest)) {
      singleBest = nextSingleBest;
      refs.singleBest = stats.BestSingleSolveSK || null;
    }
    if (nextSingleWorst != null && (singleWorst == null || nextSingleWorst > singleWorst)) {
      singleWorst = nextSingleWorst;
      refs.singleWorst = stats.WorstSingleSolveSK || null;
    }
    if (nextAo5Best != null && (ao5Best == null || nextAo5Best < ao5Best)) {
      ao5Best = nextAo5Best;
      refs.ao5Best = stats.BestAo5StartSolveSK || null;
    }
    if (nextAo5Worst != null && (ao5Worst == null || nextAo5Worst > ao5Worst)) {
      ao5Worst = nextAo5Worst;
      refs.ao5Worst = stats.WorstAo5StartSolveSK || null;
    }
    if (nextAo12Best != null && (ao12Best == null || nextAo12Best < ao12Best)) {
      ao12Best = nextAo12Best;
      refs.ao12Best = stats.BestAo12StartSolveSK || null;
    }
    if (nextAo12Worst != null && (ao12Worst == null || nextAo12Worst > ao12Worst)) {
      ao12Worst = nextAo12Worst;
      refs.ao12Worst = stats.WorstAo12StartSolveSK || null;
    }
  }

  return {
    solveCount,
    singleBest,
    singleWorst,
    ao5Best,
    ao5Worst,
    ao12Best,
    ao12Worst,
    refs,
  };
}

function getSolveDisplayMs(solve) {
  if (!solve) return null;
  const penalty = String(solve?.penalty ?? solve?.Penalty ?? "").toUpperCase();
  if (penalty === "DNF") return null;
  const base =
    Number.isFinite(Number(solve?.time)) ? Number(solve.time)
      : Number.isFinite(Number(solve?.finalTimeMs)) ? Number(solve.finalTimeMs)
      : Number.isFinite(Number(solve?.rawTimeMs)) ? Number(solve.rawTimeMs)
      : null;
  if (!Number.isFinite(base)) return null;
  return penalty === "+2" ? base + 2000 : base;
}

function getSolveValueForAverage(solve) {
  const penalty = String(solve?.penalty ?? solve?.Penalty ?? "").toUpperCase();
  if (penalty === "DNF") return "DNF";
  const value = getSolveDisplayMs(solve);
  return Number.isFinite(value) ? value : "DNF";
}

function computeWindowAverage(solves, size) {
  const items = Array.isArray(solves) ? solves : [];
  if (items.length !== size) return null;
  return calculateAverage(items.map(getSolveValueForAverage), true)?.average ?? null;
}

function findWindowByStartRef(solves, startSolveRef, size) {
  if (!startSolveRef) return null;
  const items = Array.isArray(solves) ? solves : [];
  const startIndex = items.findIndex(
    (solve) => String(solve?.solveRef ?? solve?.SK ?? "") === String(startSolveRef)
  );
  if (startIndex < 0) return null;
  const slice = items.slice(startIndex, startIndex + size);
  return slice.length === size ? slice : null;
}

function findWindowForMetric(solves, size, variant) {
  const items = Array.isArray(solves) ? solves : [];
  if (items.length < size) return null;

  let selected = null;
  let selectedValue = null;

  for (let i = 0; i <= items.length - size; i += 1) {
    const slice = items.slice(i, i + size);
    const value = computeWindowAverage(slice, size);
    if (!Number.isFinite(value)) continue;

    if (
      selected == null ||
      (variant === "best" && value < selectedValue) ||
      (variant === "worst" && value > selectedValue)
    ) {
      selected = slice;
      selectedValue = value;
    }
  }

  return selected;
}

function findSingleSolve(solves, variant) {
  const items = Array.isArray(solves) ? solves : [];
  if (!items.length) return null;

  let selected = null;
  let selectedValue = null;

  items.forEach((solve) => {
    const value = getSolveDisplayMs(solve);
    if (!Number.isFinite(value)) return;
    if (
      selected == null ||
      (variant === "best" && value < selectedValue) ||
      (variant === "worst" && value > selectedValue)
    ) {
      selected = solve;
      selectedValue = value;
    }
  });

  return selected;
}

function compareProfileMatrixItems(a, b) {
  const aEvent = String(a?.event || "").trim().toUpperCase();
  const bEvent = String(b?.event || "").trim().toUpperCase();
  const aRank = PROFILE_TIME_MATRIX_ORDER_INDEX.get(aEvent);
  const bRank = PROFILE_TIME_MATRIX_ORDER_INDEX.get(bEvent);

  if (aRank != null && bRank != null) return aRank - bRank;
  if (aRank != null) return -1;
  if (bRank != null) return 1;
  return aEvent.localeCompare(bEvent);
}

const STAT_LIBRARY = [
  {
    type: "statsSummary",
    title: "Overview Summary",
  },
  {
    type: "lineChart",
    title: "Progress Chart",
  },
  {
    type: "percentBar",
    title: "Distribution",
  },
  {
    type: "pieChart",
    title: "Event Breakdown",
  },
  {
    type: "barChart",
    title: "Bar Chart",
  },
  {
    type: "timeTable",
    title: "Time Table",
  },
];

function getStatCardTitle(item) {
  if (!item) return "Stat Card";
  switch (item.chart) {
    case "solveCard":
      return `${item.event || DEFAULT_STAT_EVENT} Solve`;
    case "averageCard":
      return `${item.event || DEFAULT_STAT_EVENT} Average`;
    case "statsSummary":
      return item.scope === "all-events" ? "Overview Summary" : `${item.event || DEFAULT_STAT_EVENT} Summary`;
    case "lineChart":
      return `${item.event || DEFAULT_STAT_EVENT} Progress`;
    case "percentBar":
      return `${item.event || DEFAULT_STAT_EVENT} Distribution`;
    case "pieChart":
      return "Event Breakdown";
    case "barChart":
      return `${item.event || DEFAULT_STAT_EVENT} Bar Chart`;
    case "timeTable":
      return `${item.event || DEFAULT_STAT_EVENT} Time Table`;
    default:
      return "Stat Card";
  }
}

function getProfileStatItemClass(chart) {
  switch (chart) {
    case "solveCard":
      return "profileStatsItem profileStatsItem--savedSolve";
    case "averageCard":
      return "profileStatsItem profileStatsItem--savedAverage";
    case "statsSummary":
      return "profileStatsItem profileStatsItem--summary";
    case "lineChart":
      return "profileStatsItem profileStatsItem--line";
    case "percentBar":
      return "profileStatsItem profileStatsItem--distribution";
    case "barChart":
      return "profileStatsItem profileStatsItem--bar";
    case "timeTable":
      return "profileStatsItem profileStatsItem--table";
    case "pieChart":
      return "profileStatsItem profileStatsItem--pie";
    default:
      return "profileStatsItem";
  }
}

function getProfileStatsChromeStyle(profile) {
  const style = getProfileChartStyle(profile);
  const primary = style?.primary || profile?.Color || profile?.color || "#2EC4B6";
  const accent = style?.accent || primary;
  const stops = Array.isArray(style?.stops) ? style.stops : [primary, accent, primary];

  return {
    "--profile-stats-card-border": withAlpha(primary, 0.82),
    "--profile-stats-card-border-soft": withAlpha(primary, 0.32),
    "--profile-stats-card-border-hover": withAlpha(primary, 0.65),
    "--profile-stats-card-shadow": withAlpha(primary, 0.18),
    "--profile-stats-card-glow": withAlpha(accent, 0.18),
    "--profile-stats-card-bg-top": withAlpha(stops[1] || primary, 0.1),
    "--profile-stats-card-bg-bottom": withAlpha(stops[0] || primary, 0.18),
  };
}

// Saved solve/average tile. When a taller neighbour stretches its grid row well past
// the tile's own content, it switches to the tall Post layout (puzzle, name, big time).
// The tall tile is size-contained so it never drives the row height itself.
const TALL_TILE_MIN_HEIGHT = 220;
const TALL_TILE_EXTRA = 80;

function ProfileSolveTile({ className, postProps }) {
  const ref = useRef(null);
  const compactContentHeightRef = useRef(0);
  const [tall, setTall] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const height = el.getBoundingClientRect().height;
      if (!el.classList.contains("profileStatsItem--tall")) {
        const post = el.querySelector(".post");
        if (post) {
          const style = window.getComputedStyle(post);
          const chrome =
            parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
            parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
          const content = Array.from(post.children).reduce(
            (max, child) => Math.max(max, child.getBoundingClientRect().height),
            0
          );
          compactContentHeightRef.current = content + chrome;
        }
      }
      const compactHeight = compactContentHeightRef.current;
      setTall(
        compactHeight > 0 &&
          height >= TALL_TILE_MIN_HEIGHT &&
          height >= compactHeight + TALL_TILE_EXTRA
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className={`${className} ${tall ? "profileStatsItem--tall" : ""}`}>
      <Post {...postProps} layout={tall ? "tall" : "default"} />
    </div>
  );
}

// Shown in place of a section the viewer isn't allowed to see.
function ProfilePrivateNotice({ what, viewedID, followState, privateAccount }) {
  const notFollowing = followState === "none" || followState === "follow-back";
  let hint = `@${viewedID} keeps their ${what} private.`;
  if (privateAccount && notFollowing) {
    hint = `@${viewedID} has a private account. Follow them to request access.`;
  } else if (followState === "requested") {
    hint = `Your follow request to @${viewedID} is waiting for approval.`;
  } else if (notFollowing) {
    hint = `@${viewedID} only shows their ${what} to some people. Following them may unlock it.`;
  }
  return (
    <div className="profilePrivateNotice">
      <div className="profilePrivateNotice__title">These {what} are private</div>
      <div className="profilePrivateNotice__hint">{hint}</div>
    </div>
  );
}

function Profile({
  user,
  setUser,
  deletePost: deletePostProp,
  showPlayerBar = true,
  onJoinLiveRoom,
  liveRoomBusy = false,
  liveRoomError = "",
  onOpenSettings,
}) {
  const { runDb } = useDbStatus();
  const { settings } = useSettings();
  const { userID: paramID } = useParams();
  const isOwn = !paramID || paramID === user?.UserID;
  const viewID = isOwn ? user?.UserID : paramID;

  const [viewedProfile, setViewedProfile] = useState(null);
  const [followBusy, setFollowBusy] = useState(false);

  // What the server says this viewer may see; the owner sees everything.
  const viewerAccess = isOwn ? null : viewedProfile?.Viewer || null;
  const canViewSection = (section) => isOwn || viewerAccess?.canView?.[section] === true;
  // Reloads gated data when a follow changes what the viewer may see.
  const accessKey = isOwn ? "self" : JSON.stringify(viewerAccess?.canView || null);

  const isFollowing = !!user?.Friends?.includes(viewID);
  const followState = (() => {
    if (isOwn) return null;
    if (isFollowing) return viewerAccess?.relationship === "friend" ? "friends" : "following";
    if (viewerAccess?.followRequested) return "requested";
    return viewerAccess?.followsYou ? "follow-back" : "none";
  })();
  const [viewedSessions, setViewedSessions] = useState({});
  const [viewedSessionCatalog, setViewedSessionCatalog] = useState({});
  const [viewedSessionStats, setViewedSessionStats] = useState({});
  const [posts, setPosts] = useState([]);
  const [selectedPost, setSelectedPost] = useState(null);
  const [selectedProfileCard, setSelectedProfileCard] = useState(null);
  const [activeTab, setActiveTab] = useState(0);

  const [visibleStats, setVisibleStats] = useState(DEFAULT_VISIBLE_STATS);
  const [draftVisibleStats, setDraftVisibleStats] = useState(DEFAULT_VISIBLE_STATS);
  const [editingStats, setEditingStats] = useState(false);
  const [activeGroupID, setActiveGroupID] = useState(SAVED_STATS_LIST_ID);
  const [draftGroupName, setDraftGroupName] = useState("");
  const [draftGroupVisible, setDraftGroupVisible] = useState(false);
  const [newListName, setNewListName] = useState(null);
  const [dragKey, setDragKey] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const draftKeyCounterRef = useRef(0);
  const nextDraftKey = () => {
    draftKeyCounterRef.current += 1;
    return `draft-${draftKeyCounterRef.current}`;
  };
  const pendingSolveRequestsRef = useRef(new Set());

  const formatPostDate = (value) => {
    const d = value instanceof Date ? value : new Date(value);
    if (!d || isNaN(d.getTime())) return String(value ?? "");

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfThatDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((startOfToday - startOfThatDay) / (1000 * 60 * 60 * 24));

    const timeStr = d.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    if (diffDays === 0) return `Today at ${timeStr}`;
    if (diffDays === 1) return `Yesterday at ${timeStr}`;

    const dateStr = d.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    return `${dateStr} ${timeStr}`;
  };

  useEffect(() => {
    const loadProfile = async () => {
      if (isOwn) {
        setViewedProfile(user);
        const nextVisibleStats =
          Array.isArray(user?.VisibleStats) && user.VisibleStats.length > 0
            ? user.VisibleStats
            : DEFAULT_VISIBLE_STATS;
        setVisibleStats(nextVisibleStats);
        setDraftVisibleStats(nextVisibleStats);
      } else {
        try {
          const prof = await getUser(viewID);
          setViewedProfile({ ...prof, UserID: viewID });
          if (prof?.Viewer?.canView?.profileStats !== true) {
            setViewedSessionCatalog({});
            setViewedSessionStats({});
          }
          if (prof?.Viewer?.canView?.posts !== true) setPosts([]);
          const nextVisibleStats =
            Array.isArray(prof?.VisibleStats) && prof.VisibleStats.length > 0
              ? prof.VisibleStats
              : DEFAULT_VISIBLE_STATS;
          setVisibleStats(nextVisibleStats);
          setDraftVisibleStats(nextVisibleStats);
        } catch (err) {
          console.error("Error loading profile:", err);
        }
      }
    };
    loadProfile();
  }, [viewID, user, isOwn]);

  useEffect(() => {
    const loadSessions = async () => {
      if (!viewID) return;
      if (!isOwn && !viewedProfile) return;
      if (!canViewSection("profileStats")) return;

      try {
        const sessionItems = await getSessions(viewID);

        const solveCache = {};
        const catalog = {};
        const statsByEvent = {};

        for (const session of sessionItems) {
          const ev = (session.Event || "UNKNOWN").toUpperCase();
          const sid = session.SessionID || "main";

          if (!catalog[ev]) catalog[ev] = [];
          if (!statsByEvent[ev]) statsByEvent[ev] = {};

          if (!catalog[ev].includes(sid)) catalog[ev].push(sid);
          statsByEvent[ev][sid] = session.Stats || null;
        }

        setViewedSessions(solveCache);
        setViewedSessionCatalog(catalog);
        setViewedSessionStats(statsByEvent);
      } catch (err) {
        console.error("Failed to fetch sessions:", err);
      }
    };

    loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewID, accessKey, !!viewedProfile]);

  // Solves fetched under an older access level may be empty; refetch.
  useEffect(() => {
    setViewedSessions({});
  }, [viewID, accessKey]);

  useEffect(() => {
    setActiveGroupID(SAVED_STATS_LIST_ID);
    setActiveTab(0);
    setNewListName(null);
  }, [viewID]);

  const eventMatrixConfig = useMemo(
    () => normalizeEventMatrixConfig(viewedProfile?.ProfileEventMatrix),
    [viewedProfile?.ProfileEventMatrix]
  );

  const statLists = useMemo(
    () => normalizeStatLists(viewedProfile?.StatLists),
    [viewedProfile?.StatLists]
  );
  // Visitors only see lists the owner made visible that have something in them.
  const savedGroups = useMemo(
    () => statLists.filter((list) => isOwn || (list.visible && list.items.length > 0)),
    [isOwn, statLists]
  );
  const showSavedTab = isOwn || savedGroups.length > 0;
  const isSavedTab = activeTab === 2 && showSavedTab;
  const mainGroup = useMemo(
    () => ({ id: PROFILE_MAIN_LIST_ID, name: "Profile", items: visibleStats, builtIn: true }),
    [visibleStats]
  );
  const activeGroup = isSavedTab
    ? savedGroups.find((group) => group.id === activeGroupID) || savedGroups[0]
    : mainGroup;
  const activeItems = activeGroup.items;
  const isMainGroup = activeGroup.id === PROFILE_MAIN_LIST_ID;

  useEffect(() => {
    if (!viewID) return;
    if (!canViewSection("profileStats")) return;

    const needsSolves = (item) =>
      item &&
      !isSavedProfileCard(item) &&
      item.chart !== "pieChart" &&
      item.chart !== "statsSummary" &&
      item.scope !== "all-events" &&
      item.event;

    const requests = (editingStats ? [...activeItems, ...draftVisibleStats] : activeItems)
      .filter(needsSolves)
      .map((item) => ({
        event: String(item.event || "").toUpperCase(),
        session: item.session || "all",
      }))
      .filter(({ event }) => Boolean(event));

    const uniqueRequests = requests.filter(
      (entry, index, arr) =>
        arr.findIndex((item) => item.event === entry.event && item.session === entry.session) === index
    );

    uniqueRequests.forEach(({ event, session }) => {
      const cacheKey = `${event}::${session}`;
      if (Array.isArray(viewedSessions[cacheKey])) return;
      if (pendingSolveRequestsRef.current.has(cacheKey)) return;

      pendingSolveRequestsRef.current.add(cacheKey);

      (async () => {
        try {
          const solves =
            session === "all"
              ? await getLastNSolvesByEvent(viewID, event, PROFILE_SOLVE_QUERY_LIMIT)
              : await getLastNSolvesBySession(viewID, event, session, PROFILE_SOLVE_QUERY_LIMIT);

          setViewedSessions((prev) => {
            if (Array.isArray(prev[cacheKey])) return prev;
            return {
              ...prev,
              [cacheKey]: (solves || [])
                .map((solve, index) => normalizeSolve(solve, index))
                .filter(Boolean),
            };
          });
        } catch (err) {
          console.error("Error fetching profile solves for", event, session, err);
          setViewedSessions((prev) => {
            if (Array.isArray(prev[cacheKey])) return prev;
            return { ...prev, [cacheKey]: [] };
          });
        } finally {
          pendingSolveRequestsRef.current.delete(cacheKey);
        }
      })();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewID, viewedSessions, activeItems, editingStats, draftVisibleStats, accessKey]);

  useEffect(() => {
    const loadPosts = async () => {
      try {
        const fresh = await getPosts(viewID);
        setPosts(fresh);
      } catch (err) {
        console.error("Failed to fetch posts:", err);
      }
    };
    if (viewID && canViewSection("posts")) loadPosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewID, accessKey]);

  const handleDeletePost = async (ts) => {
    try {
      await deletePostProp(ts);
      const fresh = await getPosts(viewID);
      setPosts(fresh);
      setSelectedPost(null);
    } catch (err) {
      console.error("Failed to delete post:", err);
    }
  };

  const handleAddComment = async (comment) => {
    if (!selectedPost) return;
    const ts = selectedPost.DateTime || selectedPost.date;
    const newComment = {
      text: comment,
      author:
        user?.Username ||
        user?.Name ||
        user?.username ||
        user?.name ||
        "You",
      userID: user?.UserID || "",
      color: user?.Color || user?.color || "#FFFFFF",
      profileEvent: user?.ProfileEvent || user?.profileEvent || "333",
      profileScramble: user?.ProfileScramble || user?.profileScramble || "",
      createdAt: new Date().toISOString(),
    };
    const updatedComments = [...(selectedPost.Comments || []), newComment];
    const updated = { ...selectedPost, Comments: updatedComments };

    setPosts((pl) => pl.map((p) => (p === selectedPost ? updated : p)));
    setSelectedPost(updated);

    try {
      const result = await runDb("Adding comment", () => addPostComment(viewID, ts, comment));
      if (Array.isArray(result?.comments)) {
        const saved = { ...updated, Comments: result.comments };
        setPosts((pl) => pl.map((p) => (p === updated ? saved : p)));
        setSelectedPost((current) => (current === updated ? saved : current));
      }
    } catch (err) {
      console.error("Failed to save comment:", err);
      setPosts((pl) => pl.map((p) => (p === updated ? selectedPost : p)));
      setSelectedPost((current) => (current === updated ? selectedPost : current));
    }
  };

  const applyFollowResult = (updated) => {
    if (!updated) return;
    setUser((prev) => ({
      ...prev,
      Friends: updated.Friends || [],
      StatsAllowedFriends: updated.StatsAllowedFriends || [],
    }));
  };

  // Refetch the viewed profile so Viewer access (and so gated data) updates.
  const refreshViewedProfile = async () => {
    try {
      const prof = await getUser(viewID);
      setViewedProfile({ ...prof, UserID: viewID });
    } catch (err) {
      console.error("Error reloading profile:", err);
    }
  };

  const handleFollow = async () => {
    if (!user || isOwn || followBusy) return;
    setFollowBusy(true);
    try {
      const { user: updated } = await runDb("Following", () => followUser(viewID));
      applyFollowResult(updated);
      await refreshViewedProfile();
    } catch (err) {
      console.error("Failed to follow:", err);
    } finally {
      setFollowBusy(false);
    }
  };

  const handleUnfollow = async () => {
    if (!user || isOwn || followBusy) return;
    const prompt =
      followState === "requested"
        ? `Cancel your follow request to @${viewID}?`
        : `Unfollow @${viewID}?`;
    if (!window.confirm(prompt)) return;
    setFollowBusy(true);
    try {
      const { user: updated } = await runDb("Unfollowing", () => unfollowUser(viewID));
      applyFollowResult(updated);
      await refreshViewedProfile();
    } catch (err) {
      console.error("Failed to unfollow:", err);
    } finally {
      setFollowBusy(false);
    }
  };

  const persistStatLists = async (nextLists) => {
    const serialized = serializeStatLists(nextLists);
    await runDb("Saving stat lists", () => updateUser(user.UserID, { StatLists: serialized }));
    setUser((prev) => ({ ...prev, StatLists: serialized }));
  };

  const handleSaveStats = async () => {
    // __k only exists to keep organizer tiles stable while dragging.
    const nextItems = draftVisibleStats.map(({ __k, ...item }) => item);
    try {
      if (isMainGroup) {
        await runDb("Saving profile stats", () =>
          updateUser(user.UserID, { VisibleStats: nextItems })
        );
        setVisibleStats(nextItems);
        setUser((prev) => ({ ...prev, VisibleStats: nextItems }));
      } else {
        await persistStatLists(
          statLists.map((list) =>
            list.id === activeGroup.id
              ? {
                  ...list,
                  name: list.builtIn ? list.name : cleanStatListName(draftGroupName) || list.name,
                  items: nextItems,
                  visible: draftGroupVisible,
                }
              : list
          )
        );
      }
      setEditingStats(false);
    } catch (err) {
      console.error("Failed to update profile stats:", err);
    }
  };

  // Event bests list options save as soon as they change, separate from "Save layout".
  const updateEventMatrixConfig = async (changes) => {
    const previous = eventMatrixConfig;
    const next = normalizeEventMatrixConfig({ ...previous, ...changes });
    setUser((prev) => ({ ...prev, ProfileEventMatrix: next }));
    try {
      await runDb("Saving event bests list", () =>
        updateUser(user.UserID, { ProfileEventMatrix: next })
      );
    } catch (err) {
      console.error("Failed to update event bests list:", err);
      setUser((prev) => ({ ...prev, ProfileEventMatrix: previous }));
    }
  };

  const handleCreateList = async () => {
    const name = cleanStatListName(newListName);
    if (!name || statLists.length >= MAX_STAT_LISTS) return;
    const list = createStatList(name);
    try {
      await persistStatLists([...statLists, list]);
      setActiveGroupID(list.id);
      setNewListName(null);
    } catch (err) {
      console.error("Failed to create stat list:", err);
    }
  };

  const handleDeleteList = async () => {
    if (isMainGroup || activeGroup.builtIn) return;
    if (!window.confirm(`Delete the list "${activeGroup.name}" and everything saved in it?`)) return;
    try {
      await persistStatLists(statLists.filter((list) => list.id !== activeGroup.id));
      setActiveGroupID(SAVED_STATS_LIST_ID);
      setEditingStats(false);
    } catch (err) {
      console.error("Failed to delete stat list:", err);
    }
  };

  const openStatsEditor = () => {
    setDraftVisibleStats(activeItems.map((item) => ({ ...item, __k: nextDraftKey() })));
    setDraftGroupName(activeGroup.name);
    setDraftGroupVisible(activeGroup.visible === true);
    setDragKey(null);
    setDropTarget(null);
    setEditingStats(true);
  };

  const closeStatsEditor = () => {
    setEditingStats(false);
  };

  const solvesForConfig = useMemo(() => {
    return (item) => {
      if (!item?.event) return [];
      const ev = String(item.event).toUpperCase();
      const sid = item.session || "all";
      return viewedSessions[`${ev}::${sid}`] || [];
    };
  }, [viewedSessions]);

  const allEventsBreakdown = useMemo(
    () => buildAllEventsBreakdown(viewedSessionStats),
    [viewedSessionStats]
  );
  const profileTimeMatrixItems = useMemo(
    () =>
      Object.entries(viewedSessionStats || {})
        .map(([event, sessionMap]) => {
          const aggregate = aggregateProfileMatrixStats(sessionMap || {}, { mainOnly: true });
          return {
            event,
            mainOnly: true,
            scramble: getProfileEventScramble(viewedProfile, event, ""),
            solveCount: aggregate.solveCount,
            singleBest: aggregate.singleBest,
            singleWorst: aggregate.singleWorst,
            ao5Best: aggregate.ao5Best,
            ao5Worst: aggregate.ao5Worst,
            ao12Best: aggregate.ao12Best,
            ao12Worst: aggregate.ao12Worst,
            refs: aggregate.refs,
          };
        })
        .filter((item) => Number(item.solveCount || 0) > 0)
        .sort(compareProfileMatrixItems),
    [viewedProfile, viewedSessionStats]
  );
  const availableEvents = useMemo(
    () => Object.keys(viewedSessionCatalog).sort((a, b) => String(a).localeCompare(String(b))),
    [viewedSessionCatalog]
  );
  const defaultStatEvent = availableEvents[0] || DEFAULT_STAT_EVENT;

  const updateDraftStat = (index, updater) => {
    setDraftVisibleStats((prev) =>
      prev.map((item, idx) => (idx === index ? updater(item) : item))
    );
  };

  const addDraftStat = (type) => {
    setDraftVisibleStats((prev) => [
      ...prev,
      { ...createStatConfig(type, defaultStatEvent), __k: nextDraftKey() },
    ]);
  };

  const removeDraftStat = (index) => {
    setDraftVisibleStats((prev) => prev.filter((_, idx) => idx !== index));
  };

  const dropDraftStat = () => {
    if (dragKey && dropTarget && dropTarget.key !== dragKey) {
      setDraftVisibleStats((prev) => {
        const moved = prev.find((item) => item.__k === dragKey);
        if (!moved) return prev;
        const rest = prev.filter((item) => item.__k !== dragKey);
        const targetIndex = rest.findIndex((item) => item.__k === dropTarget.key);
        if (targetIndex < 0) return prev;
        rest.splice(targetIndex + (dropTarget.after ? 1 : 0), 0, moved);
        return rest;
      });
    }
    setDragKey(null);
    setDropTarget(null);
  };

  const moveDraftStat = (index, direction) => {
    setDraftVisibleStats((prev) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const recentPosts = useMemo(
    () => [...posts].sort((a, b) => getPostTimestamp(b) - getPostTimestamp(a)),
    [posts]
  );
  const openSavedProfileCard = (item) => {
    if (!item) return;
    setSelectedProfileCard(item);
  };

  const handleProfileMatrixStatSelect = async (selection) => {
    if (!selection || !viewID) return;

    const event = String(selection?.event || "").trim().toUpperCase();
    const variant = String(selection?.variant || "").trim().toLowerCase();
    const metricKey = String(selection?.metricKey || "").trim().toLowerCase();
    if (!event || !["best", "worst"].includes(variant)) return;

    const sourceItem =
      profileTimeMatrixItems.find((item) => String(item?.event || "").trim().toUpperCase() === event) || null;
    const refKey = `${metricKey}${variant === "best" ? "Best" : "Worst"}`;
    const startSolveRef = sourceItem?.refs?.[refKey] || null;
    const scopeSessions = ["main"];

    const results = await Promise.all(
      scopeSessions.map(async (scopeSessionID) => {
        const items = await getSolvesBySession(viewID, event, scopeSessionID);
        return (items || []).map((solve, index) => normalizeSolve(solve, index)).filter(Boolean);
      })
    );

    const mergedSolves = results
      .flat()
      .sort((a, b) => new Date(a?.datetime || "").getTime() - new Date(b?.datetime || "").getTime());

    if (!mergedSolves.length) return;

    if (metricKey === "single") {
      const solve =
        (startSolveRef
          ? mergedSolves.find((item) => String(item?.solveRef || "") === String(startSolveRef))
          : null) || findSingleSolve(mergedSolves, variant);

      if (!solve) return;

      setSelectedProfileCard({
        chart: "solveCard",
        solve: { ...solve, __readOnly: true },
        createdAt: solve.datetime || new Date().toISOString(),
        note: "",
      });
      return;
    }

    const windowSize = metricKey === "ao12" ? 12 : metricKey === "ao5" ? 5 : 0;
    if (!windowSize) return;

    const solvesForWindow =
      (startSolveRef ? findWindowByStartRef(mergedSolves, startSolveRef, windowSize) : null) ||
      findWindowForMetric(mergedSolves, windowSize, variant);

    if (!solvesForWindow?.length) return;

    setSelectedProfileCard({
      chart: "averageCard",
      solves: solvesForWindow.map((solve) => ({ ...solve, __readOnly: true })),
      createdAt: solvesForWindow[solvesForWindow.length - 1]?.datetime || new Date().toISOString(),
      note: "",
    });
  };

  if (!viewedProfile) return null;
  if (!viewedProfile.UserID) return <div>Loading profile…</div>;
  // Card fill/border vars shared with the Stats page so profile cards match it.
  const tileTagSlotOptions = getTileTagSlotOptions(viewedProfile?.TagConfig);
  const profileStatsChromeStyle = {
    ...getProfileStatsChromeStyle(viewedProfile),
    ...getStatsContainerVars(settings, getProfileChartStyle(viewedProfile).primary),
  };

  const showEventMatrix = !isSavedTab && eventMatrixConfig.show;
  const showEventMatrixRail = showEventMatrix && eventMatrixConfig.orientation === "vertical";
  const showEventMatrixTop = showEventMatrix && eventMatrixConfig.orientation === "horizontal";
  const eventMatrixCard = showEventMatrix ? (
    <div className="profileStatsMatrixCard">
      {profileTimeMatrixItems.length > 0 ? (
        <AllEventsTimeMatrix
          items={profileTimeMatrixItems}
          mainOnly
          orientation={eventMatrixConfig.orientation}
          showSessionToggle={false}
          onStatSelect={handleProfileMatrixStatSelect}
        />
      ) : (
        <div className="profileStatsMatrixEmpty">No event stats yet.</div>
      )}
    </div>
  ) : null;
  const renderStatCard = (item, key) => {
    const cardClassName = getProfileStatItemClass(item.chart);

    if (item.chart === "solveCard") {
      const solve = item.solve ? { ...item.solve, __readOnly: true } : null;
      if (!solve) return null;

      return (
        <ProfileSolveTile
          key={key}
          className={cardClassName}
          postProps={{
            user: viewedProfile,
            name: viewedProfile.Name || viewedProfile.name,
            date: item.createdAt || solve.datetime || solve.createdAt,
            solveList: [solve],
            postColor: viewedProfile.Color || viewedProfile.color,
            note: item.note || "",
            showMeta: false,
            onClick: () => openSavedProfileCard(item),
            showTags: item.showTags !== false,
            tagSlots: item.tagSlots || null,
          }}
        />
      );
    }

    if (item.chart === "averageCard") {
      const solves = (Array.isArray(item.solves) ? item.solves : [])
        .map((solve) => ({ ...solve, __readOnly: true }))
        .filter(Boolean);
      if (!solves.length) return null;

      return (
        <ProfileSolveTile
          key={key}
          className={cardClassName}
          postProps={{
            user: viewedProfile,
            name: viewedProfile.Name || viewedProfile.name,
            date: item.createdAt || solves[0]?.datetime || solves[0]?.createdAt,
            solveList: solves,
            postColor: viewedProfile.Color || viewedProfile.color,
            note: item.note || "",
            showMeta: false,
            onClick: () => openSavedProfileCard(item),
            showTags: item.showTags !== false,
            tagSlots: item.tagSlots || null,
          }}
        />
      );
    }

    if (item.chart === "statsSummary") {
      const solves =
        item.scope === "all-events"
          ? []
          : solvesForConfig(item);
      const overallStats =
        item.scope === "all-events"
          ? null
          : item.session === "all"
            ? aggregateProfileStats(viewedSessionStats[item.event] || {})
            : viewedSessionStats[item.event]?.[item.session] || null;

      return (
        <div key={key} className={cardClassName}>
          <StatsSummary
            solves={solves}
            overallSolves={solves}
            overallStats={overallStats}
            allEventsBreakdown={item.scope === "all-events" ? allEventsBreakdown : null}
            mode={item.scope === "all-events" ? "all-events" : item.session === "all" ? "event-overall" : "session"}
            selectedEvent={item.event || "All Events"}
            selectedSession={item.session || "all"}
            loadedSolveCount={solves.length}
            showCurrentMetrics={true}
            viewMode={item.viewMode || "standard"}
            selectedDay=""
          />
        </div>
      );
    }

    if (item.chart === "percentBar") {
      const solves = solvesForConfig(item);
      return (
        <div key={key} className={cardClassName}>
          <PercentBar
            solves={solves.slice(-200)}
            legendItems={item.legendItems || []}
            title={item.subtitle || "Solves Distribution by Time"}
          />
        </div>
      );
    }

    if (item.chart === "lineChart") {
      const solves = solvesForConfig(item);
      return (
        <div key={key} className={cardClassName}>
          <LineChart
            solves={solves}
            title={buildLineChartTitle(item.title, item.event, item.session || "all")}
            defaultViewMode="last100"
            allowViewPicker={true}
            initialShowControls={false}
            seriesStyle={item.seriesStyle || null}
            legendItems={item.legendItems || []}
            viewMode={item.viewMode || "standard"}
          />
        </div>
      );
    }

    if (item.chart === "pieChart") {
      return (
        <div key={key} className={cardClassName}>
          <EventCountPieChart
            sessionStats={viewedSessionStats}
            profileColor={user?.Color || user?.color || "#2EC4B6"}
          />
        </div>
      );
    }

    if (item.chart === "barChart") {
      const solves = solvesForConfig(item);
      return (
        <div key={key} className={cardClassName}>
          <BarChart
            solves={solves.slice(-200)}
            seriesStyle={item.seriesStyle || null}
            legendItems={item.legendItems || []}
          />
        </div>
      );
    }

    if (item.chart === "timeTable") {
      const solves = solvesForConfig(item);
      return (
        <div key={key} className={cardClassName}>
          <TimeTable
            solves={solves.slice(-200)}
            seriesStyle={item.seriesStyle || null}
          />
        </div>
      );
    }

    return null;
  };

  return (
    <div
      className={`Page profilePage ${settings?.statsHoverGrow === true ? "profilePage--hoverGrow" : ""}`}
      style={profileStatsChromeStyle}
    >
      <ProfileHeader
        user={viewedProfile}
        currentUser={user}
        setCurrentUser={setUser}
        sessionStats={viewedSessionStats}
        isOwn={isOwn}
        onEditStats={openStatsEditor}
        onJoinLiveRoom={!isOwn ? onJoinLiveRoom : null}
        liveRoomBusy={liveRoomBusy}
        liveRoomError={liveRoomError}
        followState={followState}
        followBusy={followBusy}
        onFollow={!isOwn ? handleFollow : null}
        onUnfollow={!isOwn ? handleUnfollow : null}
        canViewFullStats={!isOwn && viewerAccess?.canView?.fullStats === true}
      />
      <ProfileGroups userID={viewID} />

      {editingStats && (
        <div className="statsEditorOverlay" onClick={closeStatsEditor}>
          <div className="statsEditor statsOrganizer" onClick={(e) => e.stopPropagation()}>
            {typeof onOpenSettings === "function" && (
              <button
                type="button"
                className="statsEditorProfileSettingsButton"
                onClick={() => {
                  closeStatsEditor();
                  onOpenSettings("profile");
                }}
              >
                Edit name &amp; profile settings
              </button>
            )}
            <div className="statsEditorHeader">
              <div>
                <h3>{isMainGroup ? "Customize stats" : `Edit ${activeGroup.name}`}</h3>
                <p>
                  {isMainGroup || draftGroupVisible
                    ? "Drag cards to reorder. This is the layout people see on your profile."
                    : "Drag cards to reorder. Only you can see this list."}
                </p>
              </div>
              <div className="statsEditorActions">
                <button type="button" className="statsEditorSecondary" onClick={closeStatsEditor}>
                  Cancel
                </button>
                <button type="button" className="statsEditorPrimary" onClick={handleSaveStats}>
                  {isMainGroup ? "Save layout" : "Save list"}
                </button>
              </div>
            </div>

            {!isMainGroup && (
              <label className="statsEditorVisibility">
                <input
                  type="checkbox"
                  checked={draftGroupVisible}
                  onChange={(e) => setDraftGroupVisible(e.target.checked)}
                />
                <span>Show this list on my profile</span>
              </label>
            )}

            {!isMainGroup && !activeGroup.builtIn && (
              <div className="statsEditorListName">
                <label className="statsEditorField">
                  <span>List name</span>
                  <input
                    type="text"
                    value={draftGroupName}
                    maxLength={MAX_STAT_LIST_NAME_LENGTH}
                    onChange={(e) => setDraftGroupName(e.target.value)}
                  />
                </label>
                <button type="button" className="statsEditorRemove" onClick={handleDeleteList}>
                  Delete list
                </button>
              </div>
            )}

            {isMainGroup && (
              <div className="statsEditorEventMatrix">
                <span className="statsEditorEventMatrixTitle">Event bests list</span>
                <label className="statsEditorCheck">
                  <input
                    type="checkbox"
                    checked={eventMatrixConfig.show}
                    onChange={(e) => updateEventMatrixConfig({ show: e.target.checked })}
                  />
                  <span>Show</span>
                </label>
                <div
                  className={`statsEditorSegmented ${eventMatrixConfig.show ? "" : "is-disabled"}`}
                  role="radiogroup"
                  aria-label="Event bests layout"
                >
                  {["vertical", "horizontal"].map((orientation) => (
                    <button
                      key={orientation}
                      type="button"
                      role="radio"
                      aria-checked={eventMatrixConfig.orientation === orientation}
                      className={eventMatrixConfig.orientation === orientation ? "is-active" : ""}
                      disabled={!eventMatrixConfig.show}
                      onClick={() => updateEventMatrixConfig({ orientation })}
                    >
                      {orientation === "vertical" ? "Vertical" : "Horizontal"}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="statsEditorLibrary">
              {STAT_LIBRARY.map((entry) => (
                <button
                  key={entry.type}
                  type="button"
                  className="statsLibraryCard"
                  onClick={() => addDraftStat(entry.type)}
                >
                  + {entry.title}
                </button>
              ))}
            </div>

            {draftVisibleStats.length === 0 && (
              <div className="profileStatGroupEmpty">No cards yet. Add one above.</div>
            )}

            <div className="statsOrganizerGrid">
              {draftVisibleStats.map((item, idx) => {
                const isWide = item.chart === "statsSummary" || item.chart === "averageCard";
                const isDropTarget = dropTarget?.key === item.__k && dragKey !== item.__k;
                return (
                  <div
                    key={item.__k}
                    className={[
                      "statsOrganizerTile",
                      isWide ? "statsOrganizerTile--wide" : "",
                      dragKey === item.__k ? "is-dragging" : "",
                      isDropTarget ? (dropTarget.after ? "is-dropAfter" : "is-dropBefore") : "",
                    ].join(" ")}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", item.__k);
                      setDragKey(item.__k);
                    }}
                    onDragOver={(e) => {
                      if (!dragKey) return;
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const after = e.clientX > rect.left + rect.width / 2;
                      if (dropTarget?.key !== item.__k || dropTarget.after !== after) {
                        setDropTarget({ key: item.__k, after });
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      dropDraftStat();
                    }}
                    onDragEnd={() => {
                      setDragKey(null);
                      setDropTarget(null);
                    }}
                  >
                    <div className="statsOrganizerBar">
                      <span className="statsOrganizerHandle" aria-hidden="true">⠿</span>
                      <span className="statsOrganizerTitle">
                        {idx + 1}. {getStatCardTitle(item)}
                      </span>

                      {isSavedProfileCard(item) && (
                        <label className="statsOrganizerToggle" title="Show the solve's tags on this tile">
                          <input
                            type="checkbox"
                            checked={item.showTags !== false}
                            onChange={(e) =>
                              updateDraftStat(idx, (current) => ({
                                ...current,
                                showTags: e.target.checked,
                              }))
                            }
                          />
                          Show tags
                        </label>
                      )}

                      {isSavedProfileCard(item) &&
                        item.showTags !== false &&
                        normalizeTileTagSlots(item.tagSlots).map((slot, slotIdx) => (
                          <select
                            key={slotIdx}
                            aria-label={`Tag ${slotIdx + 1}`}
                            title={`Tag ${slotIdx + 1} (tall tile)`}
                            value={slot}
                            onChange={(e) =>
                              updateDraftStat(idx, (current) => {
                                const nextSlots = normalizeTileTagSlots(current.tagSlots);
                                nextSlots[slotIdx] = e.target.value;
                                return { ...current, tagSlots: nextSlots };
                              })
                            }
                          >
                            <option value={TILE_TAG_AUTO}>Tag {slotIdx + 1}: Auto</option>
                            <option value={TILE_TAG_NONE}>Tag {slotIdx + 1}: None</option>
                            {tileTagSlotOptions.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                Tag {slotIdx + 1}: {opt.label}
                              </option>
                            ))}
                          </select>
                        ))}

                      {!isSavedProfileCard(item) && (
                        <select
                          aria-label="Chart type"
                          value={item.chart}
                          onChange={(e) =>
                            updateDraftStat(idx, () => ({
                              ...createStatConfig(e.target.value, item.event || defaultStatEvent),
                              __k: item.__k,
                            }))
                          }
                        >
                          <option value="lineChart">Line Chart</option>
                          <option value="statsSummary">Stats Summary</option>
                          <option value="percentBar">Distribution</option>
                          <option value="pieChart">Event Breakdown</option>
                          <option value="barChart">Bar Chart</option>
                          <option value="timeTable">Time Table</option>
                        </select>
                      )}

                      {!isSavedProfileCard(item) && chartNeedsSummaryEvent(item) && (
                        <select
                          aria-label="Event"
                          value={item.scope === "all-events" ? "__all_events__" : item.event || defaultStatEvent}
                          onChange={(e) =>
                            updateDraftStat(idx, (current) => ({
                              ...current,
                              scope: e.target.value === "__all_events__" ? "all-events" : undefined,
                              event: e.target.value === "__all_events__" ? current.event || defaultStatEvent : e.target.value,
                              session: "all",
                            }))
                          }
                        >
                          <option value="__all_events__">All Events</option>
                          {(availableEvents.length > 0 ? availableEvents : [defaultStatEvent]).map((ev) => (
                            <option key={ev} value={ev}>
                              {ev}
                            </option>
                          ))}
                        </select>
                      )}

                      {!isSavedProfileCard(item) && chartNeedsEventSession(item) && (
                        <>
                          <select
                            aria-label="Event"
                            value={item.event || defaultStatEvent}
                            onChange={(e) =>
                              updateDraftStat(idx, (current) => ({
                                ...current,
                                event: e.target.value,
                                session: "all",
                              }))
                            }
                          >
                            {(availableEvents.length > 0 ? availableEvents : [defaultStatEvent]).map((ev) => (
                              <option key={ev} value={ev}>
                                {ev}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Session"
                            value={item.session || "all"}
                            onChange={(e) =>
                              updateDraftStat(idx, (current) => ({
                                ...current,
                                session: e.target.value,
                              }))
                            }
                          >
                            <option value="all">All Sessions</option>
                            {(viewedSessionCatalog[item.event || defaultStatEvent] || []).map((sid) => (
                              <option key={sid} value={sid}>
                                {sid}
                              </option>
                            ))}
                          </select>
                        </>
                      )}

                      <span className="statsOrganizerBarSpacer" />
                      <button
                        type="button"
                        onClick={() => moveDraftStat(idx, -1)}
                        disabled={idx === 0}
                        aria-label="Move earlier"
                        title="Move earlier"
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        onClick={() => moveDraftStat(idx, 1)}
                        disabled={idx === draftVisibleStats.length - 1}
                        aria-label="Move later"
                        title="Move later"
                      >
                        →
                      </button>
                      <button
                        type="button"
                        onClick={() => removeDraftStat(idx)}
                        aria-label="Remove card"
                        title="Remove"
                      >
                        ×
                      </button>
                    </div>
                    <div className="statsOrganizerPreview" aria-hidden="true">
                      {renderStatCard(item, item.__k)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="tabContainer">
        <button
          className={`tabButton ${activeTab === 0 ? "active" : ""}`}
          onClick={() => setActiveTab(0)}
        >
          Stats
        </button>
        <button
          className={`tabButton ${activeTab === 1 ? "active" : ""}`}
          onClick={() => setActiveTab(1)}
        >
          Posts
        </button>
        {showSavedTab && (
          <button
            className={`tabButton ${activeTab === 2 ? "active" : ""}`}
            onClick={() => setActiveTab(2)}
          >
            Saved
          </button>
        )}
      </div>

      <div className="profileContent">
        {(activeTab === 0 || isSavedTab) && (
          <div className="tabPanel">
            <div className={`profileStatsPage ${showPlayerBar ? "profileStatsPage--withPlayerBar" : "profileStatsPage--noPlayerBar"}`}>
              <div className={`profileStatsLayout ${showEventMatrixRail ? "" : "profileStatsLayout--noRail"}`}>
                <div className="profileStatsMain">
                  {showEventMatrixTop && (
                    <div className="profileStatsMatrixTop">{eventMatrixCard}</div>
                  )}
                  {isSavedTab && (
                    <div className="profileStatGroups" role="tablist" aria-label="Stat lists">
                      {savedGroups.map((group) => (
                        <button
                          key={group.id}
                          type="button"
                          role="tab"
                          aria-selected={group.id === activeGroup.id}
                          className={`profileStatGroupChip ${group.id === activeGroup.id ? "is-active" : ""}`}
                          onClick={() => setActiveGroupID(group.id)}
                        >
                          {group.name}
                          {isOwn && !group.visible && (
                            <span className="profileStatGroupHidden" title="Only you can see this list">
                              Hidden
                            </span>
                          )}
                          <span className="profileStatGroupCount">{group.items.length}</span>
                        </button>
                      ))}
                      {isOwn && newListName === null && statLists.length < MAX_STAT_LISTS && (
                        <button
                          type="button"
                          className="profileStatGroupChip profileStatGroupChip--add"
                          onClick={() => setNewListName("")}
                        >
                          + New list
                        </button>
                      )}
                      {isOwn && newListName !== null && (
                        <form
                          className="profileStatGroupNew"
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleCreateList();
                          }}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={newListName}
                            maxLength={MAX_STAT_LIST_NAME_LENGTH}
                            placeholder="List name"
                            onChange={(e) => setNewListName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setNewListName(null);
                            }}
                          />
                          <button type="submit" disabled={!cleanStatListName(newListName)}>
                            Create
                          </button>
                          <button type="button" onClick={() => setNewListName(null)}>
                            Cancel
                          </button>
                        </form>
                      )}
                      {isOwn && (
                        <button
                          type="button"
                          className="profileStatGroupChip profileStatGroupChip--edit"
                          onClick={openStatsEditor}
                        >
                          Edit list
                        </button>
                      )}
                    </div>
                  )}
                  {isSavedTab && activeItems.length === 0 && (
                    <div className="profileStatGroupEmpty">
                      {isOwn
                        ? "Nothing saved here yet. Use Save to Profile on a solve, average, or stat card and pick this list."
                        : "Nothing saved here yet."}
                    </div>
                  )}
                  {canViewSection("profileStats") ? (
                    <div className="profileStatsGrid">
                      {activeItems.map((item, idx) => renderStatCard(item, idx))}
                    </div>
                  ) : (
                    <ProfilePrivateNotice
                      what="stats"
                      viewedID={viewID}
                      followState={followState}
                      privateAccount={viewedProfile?.PrivateAccount === true}
                    />
                  )}
                </div>

                {showEventMatrixRail && (
                  <aside className="profileStatsRail">{eventMatrixCard}</aside>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 1 && (
          <div className="tabPanel postsPanel">
            {!canViewSection("posts") ? (
              <ProfilePrivateNotice
                what="posts"
                viewedID={viewID}
                followState={followState}
                privateAccount={viewedProfile?.PrivateAccount === true}
              />
            ) : recentPosts.length > 0 ? (
              recentPosts.map((post, idx) => (
                (() => {
                  const statShare = post.StatShare || post.statShare || null;
                  const isStatShare = !!statShare;
                  if (isStatShare) {
                    return (
                      <div
                        key={`${post.DateTime || post.date}-${idx}`}
                        className="statFeedPost"
                        onClick={(event) => {
                          if (isInteractiveFeedTarget(event.target)) return;
                          setSelectedPost(post);
                        }}
                      >
                        <div style={{ border: `2px solid ${withAlpha(viewedProfile.Color, 0.5)}`, borderRadius: 12 }}>
                        <StatSharePost
                          note={post.Note}
                          statShare={statShare}
                          shareColor={viewedProfile.Color || viewedProfile.color || ""}
                        />
                        <div className="statFeedMeta">
                          <div className="postDate">
                            {formatPostDate(post.DateTime ? new Date(post.DateTime) : post.date)}
                          </div>
                          <div className="postNameAndPicture">
                            <NameTag
                              user={viewedProfile}
                              size="xs"
                              variant="profile-corner"
                              reverse={true}
                            />
                          </div>
                        </div>
                        </div>
                      </div>
                    );
                  }
                  return (
                <Post
                  key={`${post.DateTime || post.date}-${idx}`}
                  name={viewedProfile.Name || viewedProfile.name}
                  user={viewedProfile}
                  date={
                    post.DateTime
                      ? formatPostDate(new Date(post.DateTime))
                      : post.date
                  }
                  solveList={
                    isStatShare
                      ? []
                      : post.SolveList && post.SolveList.length
                      ? post.SolveList
                      : [
                          {
                            event: post.Event,
                            scramble: post.Scramble,
                            time: post.Time,
                            note: post.Note,
                            comments: post.Comments || [],
                          },
                        ]
                  }
                  postColor={viewedProfile.Color}
                  note={post.Note}
                  postType={post.PostType}
                  statShare={statShare}
                  onClick={() => setSelectedPost(post)}
                />
                  );
                })()
              ))
            ) : (
              <p>No posts yet.</p>
            )}
          </div>
        )}
      </div>

      {selectedPost && (
        <PostDetail
          author={viewedProfile.Name || viewedProfile.name}
          authorUser={viewedProfile}
          date={
            selectedPost.DateTime
              ? formatPostDate(new Date(selectedPost.DateTime))
              : selectedPost.date
          }
          solveList={
            (selectedPost.StatShare || selectedPost.statShare)
              ? []
              : selectedPost.SolveList && selectedPost.SolveList.length
              ? selectedPost.SolveList
              : [
                  {
                    event: selectedPost.Event,
                    scramble: selectedPost.Scramble,
                    time: selectedPost.Time,
                    note: selectedPost.Note,
                    comments: selectedPost.Comments || [],
                  },
                ]
          }
          comments={selectedPost.Comments || []}
          note={selectedPost.Note}
          postType={selectedPost.PostType}
          statShare={selectedPost.StatShare || selectedPost.statShare || null}
          postColor={viewedProfile.Color || viewedProfile.color || ""}
          onClose={() => setSelectedPost(null)}
          onDelete={() =>
            handleDeletePost(selectedPost.DateTime || selectedPost.date)
          }
          onAddComment={handleAddComment}
        />
      )}

      {selectedProfileCard && (
        <PostDetail
          author={viewedProfile.Name || viewedProfile.name}
          authorUser={viewedProfile}
          date={formatPostDate(selectedProfileCard.createdAt || new Date().toISOString())}
          solveList={
            isSavedSolveCard(selectedProfileCard)
              ? selectedProfileCard.solve
                ? [{ ...selectedProfileCard.solve, __readOnly: true }]
                : []
              : (Array.isArray(selectedProfileCard.solves) ? selectedProfileCard.solves : []).map((solve) => ({
                  ...solve,
                  __readOnly: true,
                }))
          }
          comments={[]}
          note={selectedProfileCard.note || ""}
          postType="solve"
          statShare={null}
          postColor={viewedProfile.Color || viewedProfile.color || ""}
          onClose={() => setSelectedProfileCard(null)}
        />
      )}
    </div>
  );
}

export default Profile;
