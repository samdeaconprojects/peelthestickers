import { formatTime } from "../TimeList/TimeUtils";
import { currentEventToString } from "../scrambleUtils";

export const DEFAULT_GROUP_COLOR = "#5DA9FF";
export const GROUP_COLORS = ["#5DA9FF", "#2EC4B6", "#F4C542", "#FF9F1C", "#FF5C6C", "#B388FF", "#7BD389", "#F4F4F4"];

export const COMP_EVENTS = [
  "333", "222", "444", "555", "666", "777", "333OH", "333BLD",
  "PYRAMINX", "SKEWB", "SQ1", "CLOCK", "MEGAMINX", "FTO",
];

// Mirrors COMP_FORMATS in server/lib/clubs.js.
export const COMP_FORMATS = [
  { id: "ao5", label: "Average of 5", attempts: 5 },
  { id: "ao12", label: "Average of 12", attempts: 12 },
  { id: "mo3", label: "Mean of 3", attempts: 3 },
  { id: "bo3", label: "Best of 3", attempts: 3 },
  { id: "single", label: "One solve", attempts: 1 },
];

const HOUR = 3600000;
export const COMP_DURATIONS = [
  { ms: HOUR, label: "1 hour" },
  { ms: 24 * HOUR, label: "1 day" },
  { ms: 3 * 24 * HOUR, label: "3 days" },
  { ms: 7 * 24 * HOUR, label: "1 week" },
  { ms: 14 * 24 * HOUR, label: "2 weeks" },
  { ms: 30 * 24 * HOUR, label: "30 days" },
];

export const formatLabel = (id) => COMP_FORMATS.find((f) => f.id === id)?.label || id;
export const eventLabel = (event) => currentEventToString(event);

export const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${Number(n) === 1 ? "" : "s"}`;

// Black or white, whichever reads better on the group's color.
export function inkFor(hex) {
  const n = parseInt(String(hex || "").replace("#", ""), 16);
  if (!Number.isFinite(n)) return "#fff";
  const luma = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma > 140 ? "#10181d" : "#fff";
}

export const groupVars = (color) => ({
  "--group-color": color || DEFAULT_GROUP_COLOR,
  "--group-ink": inkFor(color || DEFAULT_GROUP_COLOR),
});

export function initialsOf(name) {
  const words = String(name || "?").trim().split(/\s+/);
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

export function timeLeft(endsAt, now = Date.now()) {
  const ms = Date.parse(endsAt) - now;
  if (!(ms > 0)) return "Ended";
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} min left`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h left`;
}

export function formatWhen(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export const formatAttempt = ({ ms, penalty }) =>
  penalty === "DNF" ? "DNF" : formatTime(ms + (penalty === "+2" ? 2000 : 0), false, penalty);

export const formatResult = (value) => (value === null || value === undefined ? "–" : formatTime(value));

export const groupLink = (club) =>
  `${window.location.origin}/groups/${club.id}${
    club.visibility === "private" && club.inviteCode ? `?invite=${club.inviteCode}` : ""
  }`;
