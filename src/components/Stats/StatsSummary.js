import React, { useEffect, useMemo, useState } from "react";
import { maxOf, minOf } from "../../utils/arrayExtremes";
import { calculateRollingAverages, formatTime } from "../TimeList/TimeUtils";
import { findBestStrictWindow } from "../../utils/strictAverageUtils";
import PieChartBuilder, { getPieSliceStrokeWidth } from "./PieChartBuilder";
import { formatEventLabel } from "./AllEventsTimeMatrix";
import tagBadge from "../../assets/Tag.svg";
import "./StatsSummary.css";

const WINDOW_SPECS = [
  { key: "ao5", label: "AO5", size: 5, kind: "ao" },
  { key: "ao12", label: "AO12", size: 12, kind: "ao" },
  { key: "mo3", label: "MO3", size: 3, kind: "mo3" },
  { key: "ao25", label: "AO25", size: 25, kind: "ao" },
  { key: "ao50", label: "AO50", size: 50, kind: "ao" },
  { key: "ao100", label: "AO100", size: 100, kind: "ao" },
  { key: "ao1000", label: "AO1000", size: 1000, kind: "ao" },
];
const OVERALL_WINDOW_MINIMUMS = {
  single: 1,
  mo3: 3,
  ao5: 5,
  ao12: 12,
  ao25: 25,
  ao50: 50,
  ao100: 100,
  ao1000: 1000,
};

function solveMsAdjusted(s) {
  if (!s) return null;

  const base =
    typeof s.originalTime === "number" && isFinite(s.originalTime)
      ? s.originalTime
      : typeof s.rawTime === "number" && isFinite(s.rawTime)
      ? s.rawTime
      : typeof s.rawTimeMs === "number" && isFinite(s.rawTimeMs)
      ? s.rawTimeMs
      : typeof s.time === "number" && isFinite(s.time)
      ? s.time
      : typeof s.finalTimeMs === "number" && isFinite(s.finalTimeMs)
      ? s.finalTimeMs
      : null;

  if (base == null) return null;

  const penalty = String(s.penalty ?? s.Penalty ?? "").toUpperCase();
  if (penalty === "DNF") return null;
  if (penalty === "+2") return base + 2000;
  return typeof s.time === "number" && isFinite(s.time) ? s.time : base;
}

function toTimesForWCA(solves) {
  return (Array.isArray(solves) ? solves : []).map((s) => {
    if (!s) return "DNF";
    if (String(s.penalty ?? s.Penalty ?? "").toUpperCase() === "DNF") return "DNF";
    const adjusted = solveMsAdjusted(s);
    return adjusted == null ? "DNF" : adjusted;
  });
}

function meanMs(nums) {
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function medianMs(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function stdDevMs(nums) {
  if (nums.length < 2) return null;
  const avg = meanMs(nums);
  const variance = nums.reduce((sum, x) => sum + (x - avg) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

function stdDevFromAggregate(summary) {
  const count = Number(summary?.SolveCountIncluded || 0);
  const sum = Number(summary?.SumFinalTimeMs || 0);
  const sumSquares = Number(summary?.SumFinalTimeSqMs || 0);
  if (count < 2 || !Number.isFinite(sum) || !Number.isFinite(sumSquares)) return null;
  const mean = sum / count;
  const variance = Math.max(0, sumSquares / count - mean * mean);
  return Math.sqrt(variance);
}

function formatStatTime(msOrDnf, { average = true } = {}) {
  if (msOrDnf === "DNF") return "DNF";
  if (msOrDnf == null || !isFinite(msOrDnf)) return "—";
  return formatTime(msOrDnf, average);
}

// Worst times aren't always known (day buckets only store them up to Ao12). An
// unknown one is left blank, but keeps its line so the bests stay lined up.
function formatWorstTime(msOrDnf, options) {
  const text = formatStatTime(msOrDnf, options);
  return text === "—" ? "\u00a0" : text;
}

function formatPlus2Time(ms) {
  if (ms == null || !isFinite(ms)) return "—";
  return `+${formatTime(ms, false)}`;
}

function formatCount(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString() : "—";
}

function formatDurationMs(ms) {
  if (!Number.isFinite(Number(ms))) return "—";
  const total = Math.max(0, Math.round(Number(ms)));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const centis = Math.floor((total % 1000) / 10)
    .toString()
    .padStart(2, "0");

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${centis}`;
  }

  return `${minutes}:${String(seconds).padStart(2, "0")}.${centis}`;
}

function formatCompareLabel(label) {
  return String(label || "").trim() || "Compare";
}

function normalizeHexColor(input, fallback = "#50B6FF") {
  const value = String(input || "").trim();
  if (/^#([0-9a-f]{3})$/i.test(value)) {
    const hex = value.slice(1);
    return `#${hex.split("").map((ch) => ch + ch).join("")}`;
  }
  if (/^#([0-9a-f]{6})$/i.test(value)) return value;
  return fallback;
}

function withAlpha(hex, alpha) {
  const safeHex = normalizeHexColor(hex);
  const raw = safeHex.slice(1);
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function interpolateHexColor(a, b, ratio) {
  const safeRatio = Math.max(0, Math.min(1, Number(ratio) || 0));
  const parseHex = (input) => {
    const value = String(input || "").replace("#", "").trim();
    if (value.length !== 6) return [255, 255, 255];
    return [
      parseInt(value.slice(0, 2), 16),
      parseInt(value.slice(2, 4), 16),
      parseInt(value.slice(4, 6), 16),
    ];
  };
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const mix = (start, end) => Math.round(start + (end - start) * safeRatio);
  return `#${[mix(ar, br), mix(ag, bg), mix(ab, bb)]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

function getGraphScaleColor(ratio) {
  const safeRatio = Math.max(0, Math.min(1, Number(ratio) || 0));
  if (safeRatio <= 0.25) {
    return interpolateHexColor("#00ff00", "#00e676", safeRatio / 0.25);
  }
  if (safeRatio <= 0.7) {
    return interpolateHexColor("#00e676", "#ffff00", (safeRatio - 0.25) / 0.45);
  }
  if (safeRatio <= 0.95) {
    return interpolateHexColor("#ffff00", "#ffa500", (safeRatio - 0.7) / 0.25);
  }
  return interpolateHexColor("#ffa500", "#ff0000", (safeRatio - 0.95) / 0.05);
}

function getRelativeStatColor(currentValue, baselineValue, spreadValue) {
  if (![currentValue, baselineValue].every((value) => Number.isFinite(Number(value)))) {
    return null;
  }

  const current = Number(currentValue);
  const baseline = Number(baselineValue);
  const spread = Math.max(
    Number.isFinite(Number(spreadValue)) ? Number(spreadValue) : 0,
    Math.abs(current - baseline),
    baseline * 0.12,
    500
  );
  if (!(spread > 0)) return null;

  const normalized = (current - (baseline - spread)) / (spread * 2);
  const ratio = Math.max(0, Math.min(1, normalized));
  return getGraphScaleColor(ratio);
}

function formatDateRange(solves) {
  const input = Array.isArray(solves) ? solves : [];
  if (!input.length) return "—";
  const first = input[0]?.datetime || input[0]?.createdAt;
  const last = input[input.length - 1]?.datetime || input[input.length - 1]?.createdAt;
  if (!first || !last) return "—";

  const fmt = (iso) => {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return "";
    return d.toLocaleDateString(undefined, {
      month: "numeric",
      day: "numeric",
      year: "2-digit",
    });
  };

  const start = fmt(first);
  const end = fmt(last);
  return start && end ? `${start} - ${end}` : "—";
}

function formatDateRangeToPresent({ firstAt = null, fallbackSolves = [] } = {}) {
  const input = Array.isArray(fallbackSolves) ? fallbackSolves : [];
  const fallbackFirst = input[0]?.datetime || input[0]?.createdAt || null;
  const first =
    firstAt && fallbackFirst
      ? String(firstAt) < String(fallbackFirst)
        ? firstAt
        : fallbackFirst
      : firstAt || fallbackFirst;
  if (!first) return "—";

  const fmt = (value) => {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleDateString(undefined, {
      month: "numeric",
      day: "numeric",
      year: "2-digit",
    });
  };

  const start = fmt(first);
  return start ? `${start} - Now` : "—";
}

function getSolveDate(solve) {
  const raw = solve?.datetime || solve?.createdAt || solve?.DateTime || solve?.dateTime;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
}

function getLocalDayKey(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDayLabel(dayKey) {
  if (!dayKey) return "—";
  const date = new Date(`${dayKey}T12:00:00`);
  if (!Number.isFinite(date.getTime())) return dayKey;
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatClockTime(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

// fullIndex is relative to the solves loaded in memory; indexOffset is the
// number of older solves in scope that aren't loaded, so ranges read as
// absolute solve numbers. A null offset means real numbers can't be known
// (e.g. tag filters), so the range is left blank rather than shown wrong.
function formatIndexRange(solves, indexOffset = 0) {
  if (indexOffset === null) return "";
  const input = Array.isArray(solves) ? solves : [];
  if (!input.length) return "—";
  const first = input[0]?.fullIndex;
  const last = input[input.length - 1]?.fullIndex;
  if (!Number.isFinite(first) || !Number.isFinite(last)) return "—";
  const offset = Number.isFinite(indexOffset) && indexOffset > 0 ? indexOffset : 0;

  return `${(first + offset + 1).toLocaleString()}-${(last + offset + 1).toLocaleString()}`;
}

function getLastSolveDisplay(solves) {
  const input = Array.isArray(solves) ? solves : [];
  const last = input[input.length - 1];
  if (!last) return null;
  if (String(last.penalty ?? last.Penalty ?? "").toUpperCase() === "DNF") return "DNF";
  return solveMsAdjusted(last);
}

function computeMo3Value(times) {
  if (times.length < 3) return null;
  if (times.some((t) => t === "DNF")) return "DNF";
  const nums = times.filter((t) => typeof t === "number" && isFinite(t));
  if (nums.length !== 3) return null;
  return meanMs(nums);
}

function computeMeanWindow(nums) {
  if (!nums.every((n) => typeof n === "number" && isFinite(n))) return null;
  return meanMs(nums);
}

function computeWindowStat(solves, spec) {
  const input = Array.isArray(solves) ? solves : [];
  if (input.length < spec.size) return { current: null, best: null, worst: null };

  const timesForWCA = toTimesForWCA(input);
  const windows = spec.kind === "ao" ? calculateRollingAverages(timesForWCA, spec.size) : [];
  const numeric = input.map(solveMsAdjusted);

  for (let i = 0; spec.kind !== "ao" && i <= input.length - spec.size; i += 1) {
    let value = null;

    if (spec.kind === "mo3") {
      value = computeMo3Value(timesForWCA.slice(i, i + spec.size));
    } else {
      value = computeMeanWindow(numeric.slice(i, i + spec.size));
    }

    windows.push(value);
  }

  const current = windows[windows.length - 1] ?? null;
  const numericValues = windows.filter((v) => typeof v === "number" && isFinite(v));
  const hasOnlyDnfWindows = numericValues.length === 0 && windows.some((value) => value === "DNF");

  return {
    current,
    best: numericValues.length ? minOf(numericValues) : hasOnlyDnfWindows ? "DNF" : null,
    worst: numericValues.length ? maxOf(numericValues) : hasOnlyDnfWindows ? "DNF" : null,
  };
}

function buildViewSummary(solves, indexOffset = 0) {
  const input = Array.isArray(solves) ? solves : [];
  if (!input.length) return null;

  const numeric = input.map(solveMsAdjusted).filter((x) => typeof x === "number" && isFinite(x));
  const plus2Values = input
    .filter((s) => String(s.penalty ?? s.Penalty ?? "").toUpperCase() === "+2")
    .map(solveMsAdjusted)
    .filter((x) => typeof x === "number" && isFinite(x));

  const metrics = {};
  for (const spec of WINDOW_SPECS) {
    metrics[spec.key] = {
      ...computeWindowStat(input, spec),
      strictBest:
        spec.key === "mo3" || spec.key === "ao5" || spec.key === "ao12"
          ? findBestStrictWindow(input, spec.size, spec.kind)?.value ?? null
          : null,
    };
  }

  return {
    solveCount: input.length,
    dateRange: formatDateRange(input),
    indexRange: formatIndexRange(input, indexOffset),
    single: {
      current: getLastSolveDisplay(input),
      best: numeric.length ? minOf(numeric) : null,
      worst: numeric.length ? maxOf(numeric) : null,
    },
    metrics,
    mean: meanMs(numeric),
    median: medianMs(numeric),
    stdDev: stdDevMs(numeric),
    plus2Count: plus2Values.length,
    plus2Best: plus2Values.length ? minOf(plus2Values) : null,
    sum: numeric.reduce((sum, value) => sum + value, 0),
    dnfCount: input.filter((s) => String(s.penalty ?? s.Penalty ?? "").toUpperCase() === "DNF").length,
  };
}

const BUCKET_METRIC_FIELDS = [
  ["mo3", "Mo3"],
  ["ao5", "Ao5"],
  ["ao12", "Ao12"],
  ["ao25", "Ao25"],
  ["ao50", "Ao50"],
  ["ao100", "Ao100"],
  ["ao1000", "Ao1000"],
];

// First candidate that is a real time; null/0 mean "not recorded" rather than 0.00.
function pickMetric(...candidates) {
  for (const candidate of candidates) {
    if (candidate == null || candidate === "") continue;
    const numeric = Number(candidate);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return null;
}

function buildBucketViewSummary(
  bucketSummary,
  bucketItems = [],
  overallStats = null,
  visibleRangeSummary = null
) {
  if (!bucketSummary) return null;

  const items = Array.isArray(bucketItems) ? bucketItems : [];
  const sortedDays = items
    .map((item) => String(item?.BucketDay || "").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  const startDay = sortedDays[0] || "";
  const endDay = sortedDays[sortedDays.length - 1] || "";
  const dateRange =
    startDay && endDay
      ? formatDateRange([{ datetime: `${startDay}T12:00:00` }, { datetime: `${endDay}T12:00:00` }])
      : "—";

  return {
    solveCount: Number(bucketSummary?.SolveCountTotal || 0),
    dateRange,
    indexRange: items.length ? `${items.length.toLocaleString()} buckets` : "Bucketed range",
    single: {
      current: null,
      best: pickMetric(
        bucketSummary?.BestSingleMs,
        visibleRangeSummary?.single?.best,
        overallStats?.BestSingleMs
      ),
      worst: pickMetric(bucketSummary?.WorstSingleMs, visibleRangeSummary?.single?.worst),
    },
    metrics: Object.fromEntries(
      BUCKET_METRIC_FIELDS.map(([key, field]) => [
        key,
        {
          current: null,
          best: pickMetric(
            bucketSummary?.[`Best${field}Ms`],
            visibleRangeSummary?.metrics?.[key]?.best,
            overallStats?.[`Best${field}Ms`]
          ),
          // Buckets only store worst values up to ao12; longer windows come from loaded solves.
          worst: pickMetric(bucketSummary?.[`Worst${field}Ms`], visibleRangeSummary?.metrics?.[key]?.worst),
          strictBest: null,
        },
      ])
    ),
    mean: Number.isFinite(Number(bucketSummary?.MeanMs)) ? Number(bucketSummary.MeanMs) : null,
    median: Number.isFinite(Number(visibleRangeSummary?.median))
      ? Number(visibleRangeSummary.median)
      : null,
    stdDev: stdDevFromAggregate(bucketSummary),
    plus2Count: Number(bucketSummary?.Plus2Count || 0),
    plus2Best: Number.isFinite(Number(bucketSummary?.Plus2BestMs))
      ? Number(bucketSummary.Plus2BestMs)
      : Number.isFinite(Number(visibleRangeSummary?.plus2Best))
        ? Number(visibleRangeSummary.plus2Best)
      : null,
    sum: Number(bucketSummary?.SumFinalTimeMs || 0),
    dnfCount: Number(bucketSummary?.DNFCount || 0),
  };
}

function buildBucketTimeViewSummary(bucketSummary, bucketItems = []) {
  if (!bucketSummary) return null;

  const items = (Array.isArray(bucketItems) ? bucketItems : [])
    .filter((item) => item && item.BucketDay)
    .sort((a, b) => String(a.BucketDay).localeCompare(String(b.BucketDay)));

  const startDay = String(items[0]?.BucketDay || "").trim();
  const endDay = String(items[items.length - 1]?.BucketDay || "").trim();
  const startDate = startDay ? new Date(`${startDay}T00:00:00`) : null;
  const endDate = endDay ? new Date(`${endDay}T00:00:00`) : null;
  const busiestDay = [...items].sort(
    (a, b) =>
      Number(b?.SolveCountTotal || 0) - Number(a?.SolveCountTotal || 0) ||
      String(a?.BucketDay || "").localeCompare(String(b?.BucketDay || ""))
  )[0] || null;

  return {
    solveCount: Number(bucketSummary?.SolveCountTotal || 0),
    dateLabel: startDay && endDay ? `${formatDayLabel(startDay)} - ${formatDayLabel(endDay)}` : "—",
    firstSolve: startDay || "—",
    lastSolve: endDay || "—",
    activeDays: items.length,
    activeHours: null,
    busiestDay: busiestDay ? `${formatDayLabel(busiestDay.BucketDay)} (${formatCount(busiestDay.SolveCountTotal)})` : "—",
    busiestHour: "—",
    fastestHour: "—",
    bestSingle: Number.isFinite(Number(bucketSummary?.BestSingleMs)) ? Number(bucketSummary.BestSingleMs) : null,
    worstSingle: Number.isFinite(Number(bucketSummary?.WorstSingleMs)) ? Number(bucketSummary.WorstSingleMs) : null,
    mean: Number.isFinite(Number(bucketSummary?.MeanMs)) ? Number(bucketSummary.MeanMs) : null,
    median: null,
    stdDev: stdDevFromAggregate(bucketSummary),
    sum: Number(bucketSummary?.SumFinalTimeMs || 0),
    dnfCount: Number(bucketSummary?.DNFCount || 0),
    spanMs:
      startDate && endDate && Number.isFinite(startDate.getTime()) && Number.isFinite(endDate.getTime())
        ? Math.max(0, endDate.getTime() - startDate.getTime())
        : null,
    topHours: [],
  };
}

function buildBucketDailyTrend(bucketItems = []) {
  return (Array.isArray(bucketItems) ? bucketItems : [])
    .filter((item) => item && item.BucketDay)
    .map((item) => ({
      dayKey: String(item.BucketDay).trim(),
      average: Number.isFinite(Number(item?.MeanMs)) ? Number(item.MeanMs) : null,
      count: Number(item?.SolveCountTotal || 0),
    }))
    .filter((item) => item.dayKey)
    .sort((a, b) => String(a.dayKey).localeCompare(String(b.dayKey)));
}

function buildRawDailyTrend(solves = []) {
  const grouped = new Map();

  for (const solve of Array.isArray(solves) ? solves : []) {
    const date = getSolveDate(solve);
    const dayKey = getLocalDayKey(date);
    if (!dayKey) continue;

    const existing = grouped.get(dayKey) || { dayKey, count: 0, numeric: [] };
    existing.count += 1;
    const adjusted = solveMsAdjusted(solve);
    if (typeof adjusted === "number" && isFinite(adjusted)) {
      existing.numeric.push(adjusted);
    }
    grouped.set(dayKey, existing);
  }

  return Array.from(grouped.values())
    .map((item) => ({
      dayKey: item.dayKey,
      average: item.numeric.length ? meanMs(item.numeric) : null,
      count: item.count,
    }))
    .sort((a, b) => String(a.dayKey).localeCompare(String(b.dayKey)));
}

function buildTrendPath(points, width, height, minValue, maxValue) {
  if (!Array.isArray(points) || points.length === 0) return "";
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const span = Math.max(1, maxValue - minValue);

  return points
    .map((point, index) => {
      const x = points.length === 1 ? safeWidth / 2 : (index / (points.length - 1)) * safeWidth;
      const y = safeHeight - ((point.value - minValue) / span) * safeHeight;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

function bucketTrendItems(items = [], maxPoints = 56, mode = "average") {
  const input = Array.isArray(items) ? items : [];
  if (input.length <= maxPoints) {
    return input.map((item) => ({
      ...item,
      startDayKey: item.dayKey,
      endDayKey: item.dayKey,
      value: mode === "count" ? Number(item.count || 0) : Number(item.average),
    }));
  }

  const bucketSize = Math.ceil(input.length / maxPoints);
  const out = [];

  for (let index = 0; index < input.length; index += bucketSize) {
    const slice = input.slice(index, index + bucketSize);
    const values = slice
      .map((item) => (mode === "count" ? Number(item.count || 0) : Number(item.average)))
      .filter((value) => Number.isFinite(value));

    if (!values.length) continue;

    out.push({
      dayKey: slice[slice.length - 1]?.dayKey || slice[0]?.dayKey || "",
      startDayKey: slice[0]?.dayKey || "",
      endDayKey: slice[slice.length - 1]?.dayKey || slice[0]?.dayKey || "",
      value: meanMs(values),
      count: meanMs(slice.map((item) => Number(item.count || 0)).filter((value) => Number.isFinite(value))),
      average: meanMs(slice.map((item) => Number(item.average)).filter((value) => Number.isFinite(value))),
    });
  }

  return out;
}

function formatTrendDayRange(startDayKey, endDayKey) {
  const start = String(startDayKey || "").trim();
  const end = String(endDayKey || "").trim();
  if (!start && !end) return "—";
  if (!start || start === end) return formatDayLabel(start || end);
  return `${formatDayLabel(start)} - ${formatDayLabel(end)}`;
}

function MiniTrendChart({ items = [], mode = "average" }) {
  const [activeIndex, setActiveIndex] = useState(-1);
  const chart = useMemo(() => {
    const normalized = bucketTrendItems(
      (Array.isArray(items) ? items : []).map((item) => ({
        dayKey: String(item?.dayKey || "").trim(),
        startDayKey: String(item?.startDayKey || item?.dayKey || "").trim(),
        endDayKey: String(item?.endDayKey || item?.dayKey || "").trim(),
        average: Number(item?.average),
        count: Number(item?.count || 0),
      })),
      56,
      mode
    )
      .filter((item) => item.dayKey && Number.isFinite(item.value));

    if (!normalized.length) return null;

    const values = normalized.map((item) => item.value);
    const minValue = minOf(values);
    const maxValue = maxOf(values);
    const path = buildTrendPath(normalized, 100, 44, minValue, maxValue);
    const first = normalized[0] || null;
    const last = normalized[normalized.length - 1] || null;
    const peak = [...normalized].sort((a, b) => b.value - a.value || String(a.dayKey).localeCompare(String(b.dayKey)))[0] || null;
    const trough = [...normalized].sort((a, b) => a.value - b.value || String(a.dayKey).localeCompare(String(b.dayKey)))[0] || null;
    const span = Math.max(1, maxValue - minValue);
    const bars = normalized.map((point, index) => {
      const step = 100 / normalized.length;
      const width = Math.max(0.8, step - 0.6);
      const x = index * step + (step - width) / 2;
      const y = 44 - ((point.value - minValue) / span) * 44;
      return {
        x,
        y,
        width,
        height: Math.max(1.5, 44 - y),
      };
    });

    return {
      points: normalized,
      path,
      bars,
      minValue,
      maxValue,
      first,
      last,
      peak,
      trough,
    };
  }, [items, mode]);

  if (!chart) {
    return <div className="ssTrendEmpty">No daily data</div>;
  }

  const activePoint =
    activeIndex >= 0 && activeIndex < chart.points.length ? chart.points[activeIndex] : null;
  const hoverLabel = activePoint
    ? formatTrendDayRange(activePoint.startDayKey, activePoint.endDayKey)
    : "Hover a bar";
  const hoverPrimary = activePoint
    ? mode === "count"
      ? `${formatCount(activePoint.count)} solves`
      : `${formatStatTime(activePoint.average)} mean`
    : mode === "count"
      ? "Solve count"
      : "Daily mean";
  const hoverSecondary = activePoint
    ? mode === "count"
      ? (Number.isFinite(activePoint.average) ? `${formatStatTime(activePoint.average)} mean` : "No average")
      : `${formatCount(activePoint.count)} solves`
    : "Move across the chart";

  return (
    <div className="ssTrendCard">
      <div className="ssTrendHover">
        <div className="ssTrendHoverLabel">{hoverLabel}</div>
        <div className="ssTrendHoverValue">{hoverPrimary}</div>
        <div className="ssTrendHoverMeta">{hoverSecondary}</div>
      </div>

      <div className="ssTrendCanvas">
        <svg className="ssTrendSvg" viewBox="0 0 100 44" preserveAspectRatio="none">
          <path className="ssTrendGridLine" d="M 0 43.5 L 100 43.5" />
          <path className="ssTrendGridLine" d="M 0 22 L 100 22" />
          {mode === "count"
            ? chart.bars.map((bar, index) => (
                <rect
                  key={`${chart.points[index]?.dayKey || index}`}
                  className={`ssTrendBar ${index === activeIndex ? "is-active" : ""}`}
                  x={bar.x}
                  y={bar.y}
                  width={bar.width}
                  height={bar.height}
                  rx="0.8"
                />
              ))
            : <path className="ssTrendLine" d={chart.path} />}
          {chart.bars.map((bar, index) => (
            <rect
              key={`hover-${chart.points[index]?.dayKey || index}`}
              className="ssTrendHitbox"
              x={bar.x}
              y="0"
              width={bar.width}
              height="44"
              rx="0.8"
              onMouseEnter={() => setActiveIndex(index)}
              onMouseLeave={() => setActiveIndex(-1)}
              onFocus={() => setActiveIndex(index)}
              onBlur={() => setActiveIndex(-1)}
            >
              <title>
                {`${formatTrendDayRange(chart.points[index]?.startDayKey, chart.points[index]?.endDayKey)} | ${
                  mode === "count"
                    ? `${formatCount(chart.points[index]?.count)} solves`
                    : `${formatStatTime(chart.points[index]?.average)} mean`
                }${
                  mode === "count" && Number.isFinite(chart.points[index]?.average)
                    ? ` | ${formatStatTime(chart.points[index]?.average)} mean`
                    : mode !== "count"
                      ? ` | ${formatCount(chart.points[index]?.count)} solves`
                      : ""
                }`}
              </title>
            </rect>
          ))}
        </svg>
        <div className="ssTrendAxis">
          <span>{formatTrendDayRange(chart.first?.startDayKey, chart.first?.endDayKey)}</span>
          <span>{formatTrendDayRange(chart.last?.startDayKey, chart.last?.endDayKey)}</span>
        </div>
      </div>
    </div>
  );
}

function buildOverallDerived(solves) {
  const input = Array.isArray(solves) ? solves : [];
  if (!input.length) return null;

  const numeric = input.map(solveMsAdjusted).filter((x) => typeof x === "number" && isFinite(x));
  const plus2Values = input
    .filter((s) => String(s.penalty ?? s.Penalty ?? "").toUpperCase() === "+2")
    .map(solveMsAdjusted)
    .filter((x) => typeof x === "number" && isFinite(x));

  return {
    singleWorst: numeric.length ? maxOf(numeric) : null,
    mo3Strict: findBestStrictWindow(input, 3, "mo3")?.value ?? null,
    ao5Strict: findBestStrictWindow(input, 5, "ao")?.value ?? null,
    ao12Strict: findBestStrictWindow(input, 12, "ao")?.value ?? null,
    mo3Worst: computeWindowStat(input, { size: 3, kind: "mo3" }).worst,
    ao5Worst: computeWindowStat(input, { size: 5, kind: "ao" }).worst,
    ao12Worst: computeWindowStat(input, { size: 12, kind: "ao" }).worst,
    mean: meanMs(numeric),
    stdDev: stdDevMs(numeric),
    sum: numeric.reduce((sum, value) => sum + value, 0),
    plus2Best: plus2Values.length ? minOf(plus2Values) : null,
  };
}

function getFirstSolveAtFromSolves(solves) {
  const input = Array.isArray(solves) ? solves : [];
  if (!input.length) return null;
  return input[0]?.datetime || input[0]?.createdAt || null;
}

function getPlus2BestFromSolves(solves) {
  let best = null;
  for (const solve of Array.isArray(solves) ? solves : []) {
    if (String(solve?.penalty ?? solve?.Penalty ?? "").toUpperCase() !== "+2") continue;
    const adjusted = solveMsAdjusted(solve);
    if (!(typeof adjusted === "number" && isFinite(adjusted))) continue;
    if (best == null || adjusted < best) best = adjusted;
  }
  return best;
}

function finiteStatOrNull(value) {
  const next = Number(value);
  return Number.isFinite(next) ? next : null;
}

function positiveStatOrNull(value) {
  const next = Number(value);
  return Number.isFinite(next) && next > 0 ? next : null;
}

function hasEnoughSolvesForMetric(metricKey, solveCountTotal) {
  const required = OVERALL_WINDOW_MINIMUMS[metricKey] ?? 1;
  const total = Number(solveCountTotal);
  if (!Number.isFinite(total)) return true;
  return total >= required;
}

function resolveOverallMetricValue(metricKey, solveCountTotal, ...candidates) {
  if (!hasEnoughSolvesForMetric(metricKey, solveCountTotal)) return null;
  for (const candidate of candidates) {
    const normalized =
      metricKey === "single" ? finiteStatOrNull(candidate) : positiveStatOrNull(candidate);
    if (normalized != null) return normalized;
  }
  return null;
}

function minFiniteStat(a, b) {
  const left = finiteStatOrNull(a);
  const right = finiteStatOrNull(b);
  if (left == null) return right;
  if (right == null) return left;
  return Math.min(left, right);
}

function maxFiniteStat(a, b) {
  const left = finiteStatOrNull(a);
  const right = finiteStatOrNull(b);
  if (left == null) return right;
  if (right == null) return left;
  return Math.max(left, right);
}

function buildTimeViewSummary(solves) {
  const input = Array.isArray(solves) ? solves : [];
  if (!input.length) return null;

  const dated = input
    .map((solve) => ({ solve, date: getSolveDate(solve) }))
    .filter((item) => item.date)
    .sort((a, b) => a.date - b.date);

  if (!dated.length) return null;

  const numeric = input.map(solveMsAdjusted).filter((x) => typeof x === "number" && isFinite(x));
  const dnfCount = input.filter((s) => String(s.penalty ?? s.Penalty ?? "").toUpperCase() === "DNF").length;

  const hourMap = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: 0,
    numeric: [],
  }));

  const dayMap = new Map();

  for (const item of dated) {
    const hour = item.date.getHours();
    hourMap[hour].count += 1;
    const adjusted = solveMsAdjusted(item.solve);
    if (typeof adjusted === "number" && isFinite(adjusted)) {
      hourMap[hour].numeric.push(adjusted);
    }

    const dayKey = getLocalDayKey(item.date);
    const existing = dayMap.get(dayKey) || { key: dayKey, count: 0, numeric: [] };
    existing.count += 1;
    if (typeof adjusted === "number" && isFinite(adjusted)) {
      existing.numeric.push(adjusted);
    }
    dayMap.set(dayKey, existing);
  }

  const activeHours = hourMap.filter((hour) => hour.count > 0);
  const activeDays = Array.from(dayMap.values());
  const busiestHour = [...activeHours].sort((a, b) => b.count - a.count || a.hour - b.hour)[0] || null;
  const busiestDay = [...activeDays].sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)))[0] || null;
  const fastestHour =
    [...activeHours]
      .filter((hour) => hour.numeric.length)
      .sort(
        (a, b) =>
          meanMs(a.numeric) - meanMs(b.numeric) ||
          b.count - a.count ||
          a.hour - b.hour
      )[0] || null;

  const firstDate = dated[0]?.date || null;
  const lastDate = dated[dated.length - 1]?.date || null;
  const spanMs = firstDate && lastDate ? lastDate.getTime() - firstDate.getTime() : null;

  return {
    solveCount: input.length,
    dateLabel: formatDateRange(input),
    firstSolve: formatClockTime(firstDate),
    lastSolve: formatClockTime(lastDate),
    activeDays: activeDays.length,
    activeHours: activeHours.length,
    busiestDay: busiestDay ? `${formatDayLabel(busiestDay.key)} (${busiestDay.count})` : "—",
    busiestHour: busiestHour
      ? `${formatClockTime(new Date(2000, 0, 1, busiestHour.hour, 0))} (${busiestHour.count})`
      : "—",
    fastestHour: fastestHour
      ? `${formatClockTime(new Date(2000, 0, 1, fastestHour.hour, 0))} (${formatStatTime(meanMs(fastestHour.numeric))})`
      : "—",
    bestSingle: numeric.length ? minOf(numeric) : null,
    worstSingle: numeric.length ? maxOf(numeric) : null,
    mean: meanMs(numeric),
    median: medianMs(numeric),
    stdDev: stdDevMs(numeric),
    sum: numeric.reduce((sum, value) => sum + value, 0),
    dnfCount,
    spanMs,
    topHours: [...activeHours]
      .sort((a, b) => b.count - a.count || a.hour - b.hour)
      .slice(0, 3)
      .map((hour) => ({
        label: formatClockTime(new Date(2000, 0, 1, hour.hour, 0)),
        count: hour.count,
        mean: hour.numeric.length ? meanMs(hour.numeric) : null,
      })),
  };
}

function StatValueButton({ children, onClick, disabled = false }) {
  if (!onClick || disabled) {
    return children;
  }

  return (
    <button
      type="button"
      className="ssStatButton"
      data-interactive="summary-stat"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

const SHARED_METRIC_COLUMNS = [
  { key: "single", label: "Single", average: false },
  { key: "mo3", label: "MO3", average: true },
  { key: "ao5", label: "AO5", average: true },
  { key: "ao12", label: "AO12", average: true },
  { key: "ao25", label: "AO25", average: true },
  { key: "ao50", label: "AO50", average: true },
  { key: "ao100", label: "AO100", average: true },
  { key: "ao1000", label: "AO1000", average: true },
];

function hasSharedMetricValue(values) {
  if (!values || typeof values !== "object") return false;
  return values.best != null || values.worst != null;
}

function getVisibleSharedMetricColumns(metricValues, solveCountTotal) {
  const total = Number(solveCountTotal);
  const hasSolveCount = Number.isFinite(total) && total > 0;

  return SHARED_METRIC_COLUMNS.filter((column) => {
    if (hasSolveCount) {
      return hasEnoughSolvesForMetric(column.key, total);
    }
    return hasSharedMetricValue(metricValues?.[column.key]);
  });
}

// How many averages there are, for the narrower layouts in StatsSummary.css: one
// row of all of them, or two even rows on phones.
// Lets the CSS size the averages row so its longest time fits its column at any
// width. Dots and colons are half as wide as digits.
function getMetricFitVars(metricCount, values = []) {
  const digits = values.reduce((widest, value) => {
    const text = formatStatTime(value);
    return Math.max(widest, text.length - (text.match(/[.:]/g) || []).length / 2);
  }, 4.5);
  return { "--ss-metrics": Math.max(1, Number(metricCount) || 0), "--ss-value-digits": digits };
}

function getSharedSummaryGridTemplate(metricCount, variant = "current") {
  const safeMetricCount = Math.max(1, Number(metricCount) || 0);
  return [
    "156px",
    ...Array.from({ length: safeMetricCount }, () => "minmax(92px, 108px)"),
    "minmax(0, 0.7fr)",
    "minmax(88px, 110px)",
    "minmax(176px, 232px)",
  ].join(" ");
}

function SharedMetricColumn({
  label,
  metricKey,
  best,
  worst,
  average = true,
  showHeader = true,
  tone = null,
  scope,
  summarySource = "primary",
  onStatSelect,
}) {
  const { prefix, value, single } = formatTileMetricParts(label);
  const isAoMetric = /^AO\d+$/i.test(String(label || "").trim());
  const isSingleMetric = metricKey === "single" || /^single$/i.test(String(label || "").trim());
  const metricNumberClass =
    value === "100" || value === "1000" ? "ssSharedMetricNumber ssSharedMetricNumber--wide" : "ssSharedMetricNumber";
  const selectValue = (variant, value) => {
    if (typeof onStatSelect !== "function") return;
    onStatSelect({
      source: summarySource,
      scope,
      kind: metricKey === "single" ? "single" : "window",
      metricKey,
      label,
      variant,
      value,
    });
  };

  return (
    <div
      className={`ssSharedMetricColumn${
        isAoMetric ? " ssSharedMetricColumn--ao" : ""
      }${isSingleMetric ? " ssSharedMetricColumn--singleMetric" : ""}`}
      style={tone ? { "--ss-best": tone.best, "--ss-worst": tone.worst } : undefined}
    >
      {showHeader ? (!single ? (
        <div className="ssMetricTileHeader ssSharedMetricHeader">
          <span className="ssMetricTilePrefix">{prefix}</span>
          <span className={`ssMetricTileNumber ${metricNumberClass}`}>{value}</span>
        </div>
      ) : (
        <div className="ssSharedColumnTitle ssSharedColumnTitle--single">Single</div>
      )) : null}
      <div className="ssSharedMetricStack">
        <SummaryTileValue
          label="BEST"
          value={best}
          className="ssMetricValue--best"
          average={average}
          emphasizeValue={isAoMetric || isSingleMetric}
          showLabel={false}
          onClick={() => selectValue("best", best)}
        />
        <SummaryTileValue
          label="WORST"
          value={worst}
          className="ssMetricValue--worst"
          average={average}
          emphasizeValue={false}
          showLabel={false}
          onClick={() => selectValue("worst", worst)}
          disabled={worst == null}
        />
      </div>
    </div>
  );
}

function buildPlus2Row(count, best, { scope, summarySource = "primary", onStatSelect } = {}) {
  const countPart = { key: "count", value: formatCount(count), tone: "ssMetricValue--strict" };
  if (!(Number(count) > 0)) return { label: "+2 Count", ...countPart };
  const canSelectBest = typeof onStatSelect === "function" && Number.isFinite(Number(best));
  return {
    label: "+2 | Best",
    parts: [
      countPart,
      {
        key: "best",
        value: formatPlus2Time(best),
        tone: "ssMetricValue--best",
        onClick: canSelectBest
          ? () =>
              onStatSelect({
                source: summarySource,
                scope,
                kind: "single",
                metricKey: "single",
                label: "+2 Best",
                variant: "plus2-best",
                value: best,
              })
          : null,
      },
    ],
  };
}

// `lines` is how many lines the column is laid out for, so a column with fewer
// rows still lines up with the one beside it.
function SharedMetaColumn({ rows = [], lines = rows.length }) {
  return (
    <div className="ssSharedMetricColumn ssSharedMetricColumn--meta">
      <div className="ssSharedMetaStack" style={{ gridTemplateRows: `repeat(${lines}, 1fr)` }}>
        {rows.map((row) => (
          <div key={row.label} className="ssSharedMetaRow">
            <span className="ssSharedMetaLabel">{row.label}</span>
            {row.parts ? (
              <span className="ssSharedMetaValue ssSharedMetaValue--parts">
                {row.parts.map((part, index) => (
                  <React.Fragment key={part.key || index}>
                    {index > 0 && <span className="ssSharedMetaDivider" aria-hidden="true">|</span>}
                    <StatValueButton onClick={part.onClick}>
                      <span className={part.tone || ""}>{part.value}</span>
                    </StatValueButton>
                  </React.Fragment>
                ))}
              </span>
            ) : (
              <span className={`ssSharedMetaValue ${row.tone || ""}`} style={row.style || undefined}>
                {row.value}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function SharedSummaryGrid({
  left,
  metricValues,
  metaRows,
  extraRows,
  solveCount = null,
  scope,
  variant = "current",
  showMetricHeaders = null,
  summarySource = "primary",
  onStatSelect,
  metricTones = null,
}) {
  const visibleMetricColumns = useMemo(
    () => getVisibleSharedMetricColumns(metricValues, solveCount),
    [metricValues, solveCount]
  );
  const hiddenMetricCount = Math.max(0, SHARED_METRIC_COLUMNS.length - visibleMetricColumns.length);
  const gridTemplateColumns = useMemo(
    () => getSharedSummaryGridTemplate(visibleMetricColumns.length, variant),
    [variant, visibleMetricColumns.length]
  );
  const metaValueFontScale = hiddenMetricCount >= 3 ? 1.08 : hiddenMetricCount >= 2 ? 1.05 : hiddenMetricCount >= 1 ? 1.02 : 1;
  const metaLabelFontScale = hiddenMetricCount >= 3 ? 1.05 : hiddenMetricCount >= 2 ? 1.03 : hiddenMetricCount >= 1 ? 1.01 : 1;
  const resolvedShowMetricHeaders = showMetricHeaders ?? (variant !== "overall");
  const metaLines = variant === "current" ? Math.max(metaRows.length, extraRows.length) : undefined;

  return (
    <div
      className={`ssSharedSummaryGrid ssSharedSummaryGrid--${variant}`}
      style={{
        "--ss-shared-grid-columns": gridTemplateColumns,
        ...getMetricFitVars(
          visibleMetricColumns.length,
          visibleMetricColumns.flatMap(({ key }) => [metricValues?.[key]?.best, metricValues?.[key]?.worst])
        ),
        "--ss-shared-meta-value-scale": metaValueFontScale,
        "--ss-shared-meta-label-scale": metaLabelFontScale,
      }}
    >
      <div className="ssSharedSummaryLead">{left}</div>
      {visibleMetricColumns.map((column) => {
        const values = metricValues?.[column.key] || {};
        return (
          <SharedMetricColumn
            key={column.key}
            label={column.label}
            metricKey={column.key}
            best={values.best}
            worst={values.worst}
            average={column.average}
            showHeader={resolvedShowMetricHeaders}
            tone={metricTones?.[column.key] || null}
            scope={scope}
            summarySource={summarySource}
            onStatSelect={onStatSelect}
          />
        );
      })}
      <div className="ssSharedSummarySpacer" aria-hidden="true" />
      {/* display: contents when wide (two grid columns, as before); on a narrow
          screen it becomes one line of every meta stat under the metrics */}
      <div className="ssSharedMetaGroup">
        <SharedMetaColumn rows={metaRows} lines={metaLines} />
        <SharedMetaColumn rows={extraRows} lines={metaLines} />
      </div>
    </div>
  );
}

function formatTileMetricParts(label) {
  const safeLabel = String(label || "").trim().toUpperCase();
  if (safeLabel === "SINGLE") {
    return { prefix: "Single", value: "", single: true };
  }

  const match = safeLabel.match(/^([A-Z]+)(\d+)$/);
  if (!match) {
    return { prefix: safeLabel, value: "", single: false };
  }

  return {
    prefix: match[1],
    value: match[2],
    single: false,
  };
}

function SummaryTileValue({
  label,
  value,
  className,
  onClick,
  disabled = false,
  average = true,
  showLabel = true,
  single = false,
  emphasizeValue = false,
}) {
  const isWorst = label === "WORST" || label === "Worst";
  const ms = Number(value);
  const lengthClass = isWorst || !Number.isFinite(ms)
    ? ""
    : ms >= 600000
      ? "ssTileMetricValue--tenMinutes"
      : ms >= 60000
        ? "ssTileMetricValue--minutes"
        : "";
  return (
    <div
      className={`ssTileMetricValueBlock ${
        label === "WORST" || label === "Worst" ? "ssTileMetricValueBlock--worst" : ""
      } ${single ? "ssTileMetricValueBlock--single" : ""}`}
    >
      {showLabel ? <div className={`ssTileMetricValueLabel ${className}`}>{label}</div> : null}
      <StatValueButton onClick={onClick} disabled={disabled}>
        <div className={`ssTileMetricValue ${className} ${emphasizeValue ? "ssTileMetricValue--emphasized" : ""}`}>
          <span className={lengthClass || undefined}>
            {isWorst ? formatWorstTime(value, { average }) : formatStatTime(value, { average })}
          </span>
        </div>
      </StatValueButton>
    </div>
  );
}

function SummaryMetricTile({
  label,
  metricKey,
  best,
  worst,
  scope = "current",
  summarySource = "primary",
  average = true,
  onStatSelect,
}) {
  const { prefix, value, single } = formatTileMetricParts(label);
  const isAoMetric = /^AO\d+$/i.test(String(label || "").trim());
  const isSingleMetric = metricKey === "single" || /^single$/i.test(String(label || "").trim());
  const selectValue = (variant, metricValue) => {
    if (typeof onStatSelect !== "function") return;
    onStatSelect({
      source: summarySource,
      scope,
      kind: metricKey === "single" ? "single" : "window",
      metricKey,
      label,
      variant,
      value: metricValue,
    });
  };

  return (
    <div className={`ssMetricTile ${single ? "ssMetricTile--single" : ""}`}>
      {!single ? (
        <div className="ssMetricTileHeader">
          <span className="ssMetricTilePrefix">{prefix}</span>
          <span className="ssMetricTileNumber">{value}</span>
        </div>
      ) : (
        <div className="ssMetricTileHeader ssMetricTileHeader--single" aria-hidden="true" />
      )}

      <div className="ssMetricTileValues">
        <SummaryTileValue
          label="BEST"
          value={best}
          className="ssMetricValue--best"
          average={average}
          emphasizeValue={isAoMetric || isSingleMetric}
          showLabel={single}
          single={single}
          onClick={() => selectValue("best", best)}
          disabled={best == null}
        />
        <SummaryTileValue
          label="WORST"
          value={worst}
          className="ssMetricValue--worst"
          average={average}
          emphasizeValue={isAoMetric || isSingleMetric}
          showLabel={single}
          single={single}
          onClick={() => selectValue("worst", worst)}
          disabled={worst == null}
        />
      </div>
    </div>
  );
}

// The window's solve count, big, over its label. When the window is only part
// of the scope the label says so: "100" over "of 55,121 solves".
function ViewCount({ count, total }) {
  const totalCount = Number(total);
  const showTotal = Number.isFinite(totalCount) && totalCount > Number(count || 0);
  return (
    <>
      <div className="ssViewCountValue">{formatCount(count)}</div>
      <div className="ssViewCountLabel">
        {showTotal ? (
          <>
            of <span className="ssViewCountTotal">{formatCount(totalCount)}</span> solves
          </>
        ) : (
          "solves"
        )}
      </div>
    </>
  );
}

// The window's dates and solve numbers as their own block: starts in one
// column, ends in another. A value that isn't a range spans the block.
function ViewRanges({ dateRange, indexRange }) {
  const renderRow = (text, separator, className) => {
    const parts = String(text || "—").split(separator);
    return (
      <div className={`ssViewMeta ${className}`}>
        {parts.length === 2 ? (
          <>
            <span>{parts[0]}</span>
            <span className="ssViewRangeDash">–</span>
            <span>{parts[1]}</span>
          </>
        ) : (
          <span className="ssViewRangeWhole">{text || "—"}</span>
        )}
      </div>
    );
  };
  return (
    <div className="ssViewRanges">
      {renderRow(dateRange, " - ", "ssViewMeta--date")}
      {indexRange !== "" && renderRow(indexRange, "-", "ssViewMeta--range")}
    </div>
  );
}

function MetaStat({ label, value, tone = "default", stacked = false }) {
  const isSigmaLabel = label === "σ";
  return (
    <div className={`ssMetaStat ssMetaStat--${tone} ${stacked ? "ssMetaStat--stacked" : ""}`}>
      <div className={`ssMetaLabel ${isSigmaLabel ? "ssMetaLabel--sigma" : ""}`}>{label}</div>
      <div className="ssMetaValue">{value}</div>
    </div>
  );
}

function TimeViewAllEventsSummary({
  view,
  timeView,
  eventBreakdownData,
  loading = false,
}) {
  const breakdownRows = Array.isArray(eventBreakdownData)
    ? eventBreakdownData
        .filter((entry) => Number(entry?.value) > 0)
        .sort((a, b) => Number(b?.value || 0) - Number(a?.value || 0))
        // event codes ("333") -> names ("3x3"), same as the event matrix card
        .map((entry, index) => ({
          ...entry,
          label: formatEventLabel(entry?.label),
          // Rank by full data, so hiding a slice doesn't recolour the rest.
          colorIndex: index,
        }))
    : [];

  // Clicking a slice hides it for now (like the other stats pies), never the
  // last one; Reset brings them all back.
  const [hiddenLabels, setHiddenLabels] = useState([]);
  const labelKey = breakdownRows.map((entry) => entry.label).join("|");
  useEffect(() => {
    const labelSet = new Set(labelKey ? labelKey.split("|") : []);
    setHiddenLabels((current) => {
      const next = current.filter((label) => labelSet.has(label));
      return next.length === current.length ? current : next;
    });
  }, [labelKey]);
  const hiddenSet = new Set(hiddenLabels);
  const visibleRows = hiddenSet.size
    ? breakdownRows.filter((entry) => !hiddenSet.has(entry.label))
    : breakdownRows;
  const handleSliceClick = (_, entry) => {
    const label = String(entry?.label || "");
    if (!label) return;
    setHiddenLabels((current) => {
      if (current.includes(label)) return current;
      const remaining = breakdownRows.filter((row) => !current.includes(row.label)).length;
      return remaining <= 1 ? current : [...current, label];
    });
  };

  if (!view) {
    return (
      <section className={`ssCard ssCard--timeAllEvents ${loading ? "is-loading" : ""}`} aria-busy={loading}>
        <div className="statsSummaryEmpty">No solves available for the selected day</div>
      </section>
    );
  }

  return (
    <section className={`ssCard ssCard--timeAllEvents ${loading ? "is-loading" : ""}`} aria-busy={loading}>
      <div className="ssTimeAllEventsLead">
        <div className="ssViewCountValue">{formatCount(view?.solveCount)}</div>
        <div className="ssViewCountLabel">solves in range</div>
        <div className="ssViewMeta">{view?.dateRange || timeView?.dateLabel || "—"}</div>
        {view?.indexRange !== "" && <div className="ssViewMeta">{view?.indexRange || "—"}</div>}
      </div>

      <div className="ssTimeAllEventsMeta">
        <MetaStat label="+2 Count" value={formatCount(view?.plus2Count)} tone="lime" />
        <MetaStat label="DNF Count" value={formatCount(view?.dnfCount)} tone="danger" />
        <MetaStat label="Sum" value={formatDurationMs(view?.sum)} tone="blue" />
      </div>

      <div className="ssTimeAllEventsBreakdown">
        <div className="ssTimeAllEventsBreakdownChart">
          {hiddenLabels.length > 0 && (
            <button
              type="button"
              className="statsToggleBtn barChartToggleBtn pieChartResetButton ssTimeAllEventsReset"
              onClick={() => setHiddenLabels([])}
            >
              Reset chart
            </button>
          )}
          <PieChartBuilder
            width="100%"
            height="100%"
            data={visibleRows}
            onSliceClick={handleSliceClick}
            legendValueMode="count-percent"
            interactive
            maxLegendItems={5}
            promoteHoveredOverflowItem
            reverseLayout
            sliceStrokeWidth={getPieSliceStrokeWidth(visibleRows.length)}
            showInnerOutline
          />
        </div>
      </div>
    </section>
  );
}

function useStatsSummaryData({
  solves,
  overallSolves = [],
  overallStats,
  allowOverallDerived = true,
  selectedEvent,
  selectedSession,
  selectedTagLabel = "",
  loadedSolveCount = null,
  solveIndexOffset = 0,
}) {
  const view = useMemo(
    () => buildViewSummary(solves, solveIndexOffset),
    [solves, solveIndexOffset]
  );
  const overallLoadedSummary = useMemo(
    () =>
      buildViewSummary(overallSolves),
    [overallSolves]
  );
  const shouldBuildOverallFallback = !overallStats;
  const overallFallback = shouldBuildOverallFallback ? overallLoadedSummary : null;
  const shouldBuildOverallDerived = allowOverallDerived && !overallStats;
  const overallDerived = useMemo(
    () => (shouldBuildOverallDerived ? buildOverallDerived(overallSolves) : null),
    [allowOverallDerived, overallSolves, overallStats, shouldBuildOverallDerived]
  );
  const overallFirstSolveFallback = useMemo(() => getFirstSolveAtFromSolves(overallSolves), [overallSolves]);
  const overallPlus2BestFallback = useMemo(() => getPlus2BestFromSolves(overallSolves), [overallSolves]);
  const hasFullOverallSolveCoverage = useMemo(() => {
    const total = Number(overallStats?.SolveCountTotal);
    const loaded = Number(overallLoadedSummary?.solveCount);
    if (Number.isFinite(total) && total >= 0 && Number.isFinite(loaded) && loaded === total) return true;
    return Number.isFinite(total) && total >= 0 && overallSolves.length === total;
  }, [overallLoadedSummary?.solveCount, overallSolves.length, overallStats?.SolveCountTotal]);

  const overall = useMemo(
    () => ({
      solveCountTotal: overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
      single: resolveOverallMetricValue(
        "single",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        minFiniteStat(overallStats?.BestSingleMs, overallLoadedSummary?.single?.best)
      ),
      mo3: resolveOverallMetricValue(
        "mo3",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestMo3Ms,
        overallLoadedSummary?.metrics?.mo3?.best
      ),
      ao5: resolveOverallMetricValue(
        "ao5",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestAo5Ms,
        overallLoadedSummary?.metrics?.ao5?.best
      ),
      ao12: resolveOverallMetricValue(
        "ao12",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestAo12Ms,
        overallLoadedSummary?.metrics?.ao12?.best
      ),
      ao25: resolveOverallMetricValue(
        "ao25",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestAo25Ms,
        overallLoadedSummary?.metrics?.ao25?.best
      ),
      ao50: resolveOverallMetricValue(
        "ao50",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestAo50Ms,
        overallLoadedSummary?.metrics?.ao50?.best
      ),
      ao100: resolveOverallMetricValue(
        "ao100",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestAo100Ms,
        overallLoadedSummary?.metrics?.ao100?.best
      ),
      ao1000: resolveOverallMetricValue(
        "ao1000",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.BestAo1000Ms,
        overallLoadedSummary?.metrics?.ao1000?.best
      ),
      mo3Strict:
        overallStats?.BestMo3StrictMs ??
        (allowOverallDerived ? overallDerived?.mo3Strict ?? null : null),
      ao5Strict:
        overallStats?.BestAo5StrictMs ??
        (allowOverallDerived ? overallDerived?.ao5Strict ?? null : null),
      ao12Strict:
        overallStats?.BestAo12StrictMs ??
        (allowOverallDerived ? overallDerived?.ao12Strict ?? null : null),
      mean: overallStats?.MeanMs ?? (allowOverallDerived ? overallDerived?.mean ?? null : null),
      median: overallStats?.MedianMs ?? overallFallback?.median ?? null,
      stdDev:
        overallStats?.SumFinalTimeSqMs != null
          ? stdDevFromAggregate(overallStats)
          : allowOverallDerived
            ? overallDerived?.stdDev ?? null
            : null,
      sum: overallStats?.SumFinalTimeMs ?? (allowOverallDerived ? overallDerived?.sum ?? null : null),
      plus2Count: overallStats?.Plus2Count ?? null,
      plus2Best:
        overallStats?.Plus2BestMs ??
        (hasFullOverallSolveCoverage ? overallPlus2BestFallback : null) ??
        (allowOverallDerived ? overallDerived?.plus2Best ?? null : null),
      dnfCount: overallStats?.DNFCount ?? null,
      firstSolveAt: overallStats?.FirstSolveAt ?? overallFirstSolveFallback ?? null,
      singleWorst: resolveOverallMetricValue(
        "single",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        maxFiniteStat(
          overallStats?.WorstSingleMs,
          overallLoadedSummary?.single?.worst ??
            (allowOverallDerived ? overallDerived?.singleWorst ?? null : null)
        )
      ),
      mo3Worst: resolveOverallMetricValue(
        "mo3",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.WorstMo3Ms,
        overallLoadedSummary?.metrics?.mo3?.worst,
        allowOverallDerived ? overallDerived?.mo3Worst ?? null : null
      ),
      ao5Worst: resolveOverallMetricValue(
        "ao5",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.WorstAo5Ms,
        overallLoadedSummary?.metrics?.ao5?.worst,
        allowOverallDerived ? overallDerived?.ao5Worst ?? null : null
      ),
      ao12Worst: resolveOverallMetricValue(
        "ao12",
        overallStats?.SolveCountTotal ?? overallSolves?.length ?? null,
        overallStats?.WorstAo12Ms,
        overallLoadedSummary?.metrics?.ao12?.worst,
        allowOverallDerived ? overallDerived?.ao12Worst ?? null : null
      ),
    }),
    [
      overallStats,
      overallFallback,
      overallLoadedSummary,
      overallDerived,
      overallSolves,
      overallFirstSolveFallback,
      overallPlus2BestFallback,
      allowOverallDerived,
      hasFullOverallSolveCoverage,
    ]
  );

  return { view, overall };
}

const EMPTY_SOLVES = [];

function useCurrentViewSummary({
  solves,
  solveIndexOffset = 0,
  bucketSummary = null,
  bucketItems = EMPTY_SOLVES,
  overallStats = null,
  overallSolves = EMPTY_SOLVES,
  allowOverallDerived = true,
}) {
  const overallLoadedSummary = useMemo(
    () =>
      buildViewSummary(overallSolves),
    [overallSolves]
  );
  const bucketOverallMetricFallback = useMemo(
    () => ({
      BestSingleMs: overallStats?.BestSingleMs ?? overallLoadedSummary?.single?.best ?? null,
      BestMo3Ms: overallStats?.BestMo3Ms ?? overallLoadedSummary?.metrics?.mo3?.best ?? null,
      BestAo5Ms: overallStats?.BestAo5Ms ?? overallLoadedSummary?.metrics?.ao5?.best ?? null,
      BestAo12Ms: overallStats?.BestAo12Ms ?? overallLoadedSummary?.metrics?.ao12?.best ?? null,
      BestAo25Ms:
        overallStats?.BestAo25Ms ??
        (allowOverallDerived ? overallLoadedSummary?.metrics?.ao25?.best ?? null : null),
      BestAo50Ms:
        overallStats?.BestAo50Ms ??
        (allowOverallDerived ? overallLoadedSummary?.metrics?.ao50?.best ?? null : null),
      BestAo100Ms:
        overallStats?.BestAo100Ms ??
        (allowOverallDerived ? overallLoadedSummary?.metrics?.ao100?.best ?? null : null),
      BestAo1000Ms:
        overallStats?.BestAo1000Ms ??
        (allowOverallDerived ? overallLoadedSummary?.metrics?.ao1000?.best ?? null : null),
      Plus2BestMs: overallStats?.Plus2BestMs ?? overallLoadedSummary?.plus2Best ?? null,
      MeanMs: overallStats?.MeanMs ?? (allowOverallDerived ? overallLoadedSummary?.mean ?? null : null),
    }),
    [allowOverallDerived, overallLoadedSummary, overallStats]
  );
  const view = useMemo(
    () => {
      const visibleRangeSummary = buildViewSummary(solves, solveIndexOffset);

      return bucketSummary
        ? buildBucketViewSummary(
            bucketSummary,
            bucketItems,
            bucketOverallMetricFallback,
            visibleRangeSummary
          )
        : visibleRangeSummary;
    },
    [bucketItems, bucketSummary, bucketOverallMetricFallback, solves, solveIndexOffset]
  );
  return view;
}

const SUMMARY_TONE_GRAY = { best: "#e5e7eb", worst: "#7b818c" };

function getViewMetricValue(view, metricKey, variant) {
  if (!view) return null;
  return metricKey === "single" ? view?.single?.[variant] : view?.metrics?.[metricKey]?.[variant];
}

// Lower is better; a stat keeps its color unless the rival strictly beats it.
function beatsRivalValue(own, rivalValue) {
  const a = Number(own);
  const b = Number(rivalValue);
  if (own == null || !Number.isFinite(a)) return false;
  if (rivalValue == null || !Number.isFinite(b)) return true;
  return a <= b;
}

// Light shade of the scope color for good values, dark shade for bad ones.
// With a rival summary, a metric only keeps the color when it beats the rival.
function buildSummaryTones(toneColor, rivalView, view) {
  const safeColor = normalizeHexColor(toneColor, "");
  if (!safeColor) return null;

  const colored = {
    best: interpolateHexColor(safeColor, "#ffffff", 0.34),
    worst: interpolateHexColor(safeColor, "#000000", 0.36),
  };
  if (!rivalView || !view) {
    return { base: colored, metrics: null, mean: colored.best, median: colored.best };
  }

  const metrics = {};
  for (const column of SHARED_METRIC_COLUMNS) {
    // Best and worst are judged separately against the rival's best and worst.
    const tone = {};
    for (const variant of ["best", "worst"]) {
      tone[variant] = beatsRivalValue(
        getViewMetricValue(view, column.key, variant),
        getViewMetricValue(rivalView, column.key, variant)
      )
        ? colored[variant]
        : SUMMARY_TONE_GRAY[variant];
    }
    metrics[column.key] = tone;
  }

  return {
    base: colored,
    metrics,
    mean: beatsRivalValue(view?.mean, rivalView?.mean) ? colored.best : SUMMARY_TONE_GRAY.best,
    median: beatsRivalValue(view?.median, rivalView?.median) ? colored.best : SUMMARY_TONE_GRAY.best,
  };
}

export const StatsSummaryCurrent = React.memo(function StatsSummaryCurrent({
  solves,
  overallStats,
  overallSolves = [],
  bucketSummary = null,
  bucketItems = [],
  allEventsBreakdown,
  mode = "session",
  loadedSolveCount = null,
  solveIndexOffset = 0,
  showCurrentMetrics = true,
  viewMode = "standard",
  summaryLayout = "row",
  selectedDay = "",
  selectedTagPills = [],
  summarySource = "primary",
  onStatSelect,
  compareSummary = null,
  eventBreakdownData = [],
  loading = false,
  overviewTone = false,
  profileColor = "#50B6FF",
  allowOverallDerived = true,
  toneColor = "",
  rival = null,
  scopeSolveTotal = null,
  onImport = null,
}) {
  const [timeTrendMode, setTimeTrendMode] = useState("average");
  const view = useCurrentViewSummary({
    solves,
    solveIndexOffset,
    bucketSummary,
    bucketItems,
    overallStats,
    overallSolves,
    allowOverallDerived,
  });
  const rivalView = useCurrentViewSummary({
    solves: rival?.solves || EMPTY_SOLVES,
    solveIndexOffset: rival ? rival.solveIndexOffset ?? 0 : 0,
    bucketSummary: rival?.bucketSummary || null,
    bucketItems: rival?.bucketItems || EMPTY_SOLVES,
    overallStats: rival?.overallStats || null,
    overallSolves: rival?.overallSolves || EMPTY_SOLVES,
    allowOverallDerived: rival?.allowOverallDerived !== false,
  });
  const summaryTones = useMemo(
    () => buildSummaryTones(toneColor, rival ? rivalView : null, view),
    [rival, rivalView, toneColor, view]
  );
  const compareView = useMemo(
    () => buildViewSummary(compareSummary?.solves || []),
    [compareSummary?.solves]
  );
  const timeView = useMemo(
    () => (bucketSummary ? buildBucketTimeViewSummary(bucketSummary, bucketItems) : buildTimeViewSummary(solves)),
    [bucketItems, bucketSummary, solves]
  );
  const timeTrendItems = useMemo(
    () => (bucketSummary ? buildBucketDailyTrend(bucketItems) : buildRawDailyTrend(solves)),
    [bucketItems, bucketSummary, solves]
  );
  const effectiveViewMode = viewMode === "time" ? "time" : bucketSummary ? "standard" : viewMode;
  const isTileLayout = effectiveViewMode === "standard" && summaryLayout === "tile";
  const hasEventBreakdownData = Array.isArray(eventBreakdownData) && eventBreakdownData.length > 0;
  const overallSpread = useMemo(() => {
    const stdDev = Number(overallStats?.SumFinalTimeSqMs != null ? stdDevFromAggregate(overallStats) : overallStats?.StdDevMs);
    if (Number.isFinite(stdDev) && stdDev > 0) return stdDev * 1.5;
    return null;
  }, [overallStats]);
  const currentMeanColor = useMemo(() => {
    return getRelativeStatColor(view?.mean, overallStats?.MeanMs, overallSpread);
  }, [overallSpread, overallStats?.MeanMs, view?.mean]);
  const currentMedianColor = useMemo(() => {
    return getRelativeStatColor(view?.median, overallStats?.MedianMs, overallSpread);
  }, [overallSpread, overallStats?.MedianMs, view?.median]);
  const resolvedProfileColor = useMemo(
    () => normalizeHexColor(profileColor, "#50B6FF"),
    [profileColor]
  );
  const overviewToneStyle = useMemo(
    () =>
      overviewTone
        ? {
            background: `var(--stats-container-force-bg, ${withAlpha(resolvedProfileColor, 0.13)})`,
            "--ss-card-border": `var(--stats-container-force-border, ${withAlpha(resolvedProfileColor, 0.3)})`,
            "--ss-card-border-hover": `var(--stats-container-force-border-hover, ${withAlpha(resolvedProfileColor, 0.65)})`,
            boxShadow: `inset 0 1px 0 var(--stats-container-force-bg, ${withAlpha(resolvedProfileColor, 0.18)})`,
          }
        : undefined,
    [overviewTone, resolvedProfileColor]
  );

  if (mode === "all-events") {
    if (effectiveViewMode === "time") {
      return (
        <TimeViewAllEventsSummary
          view={view}
          timeView={timeView}
          eventBreakdownData={eventBreakdownData}
          loading={loading}
        />
      );
    }

    return null;
  }

  if (!view) {
    return (
      <section
        className={`ssCard ${viewMode === "time" ? "ssCard--time" : "ssCard--view"} ${loading ? "is-loading" : ""}`}
        aria-busy={loading}
      >
        <div className="statsSummaryEmpty">
          {effectiveViewMode === "time" ? "No solves available for the selected day" : "No solves available"}
          {onImport && !loading && effectiveViewMode !== "time" && !selectedTagPills.length ? (
            <button type="button" className="statsSummaryEmptyImport" onClick={onImport}>
              Import from csTimer or a file
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  if (effectiveViewMode === "time" && hasEventBreakdownData) {
    return (
      <TimeViewAllEventsSummary
        view={view}
        timeView={timeView}
        eventBreakdownData={eventBreakdownData}
        loading={loading}
      />
    );
  }

  return (
    <section
      className={`ssCard ${
        effectiveViewMode === "time"
          ? "ssCard--time"
          : isTileLayout
            ? "ssCard--view ssCard--viewTile"
            : "ssCard--view ssCard--viewRow"
      } ${overviewTone ? "ssCard--overviewTone" : ""} ${loading ? "is-loading" : ""}`}
      style={
        summaryTones
          ? {
              ...(overviewToneStyle || {}),
              "--ss-best": summaryTones.base.best,
              "--ss-worst": summaryTones.base.worst,
            }
          : overviewToneStyle
      }
      aria-busy={loading}
    >
      {effectiveViewMode === "time" ? (
        timeView ? (
          <>
            <div className="ssTimeLead">
              <div className="ssViewCountValue">{formatCount(timeView.solveCount)}</div>
              <div className="ssViewCountLabel">solves in range</div>
              <div className="ssViewMeta">{timeView.dateLabel}</div>
              <div className="ssViewMeta">{formatCount(timeView.activeDays)} active days</div>
            </div>

            <div className="ssTimeBody">
              <div className="ssTimeBodyHeaderRow">
                <div className="ssTimeBodyHeader">Daily trend</div>
                <div className="ssTrendToggle" role="tablist" aria-label="Daily trend metric">
                  <button
                    type="button"
                    className={`ssTrendToggleButton ${timeTrendMode === "average" ? "is-active" : ""}`}
                    aria-pressed={timeTrendMode === "average"}
                    onClick={() => setTimeTrendMode("average")}
                  >
                    Avg
                  </button>
                  <button
                    type="button"
                    className={`ssTrendToggleButton ${timeTrendMode === "count" ? "is-active" : ""}`}
                    aria-pressed={timeTrendMode === "count"}
                    onClick={() => setTimeTrendMode("count")}
                  >
                    Count
                  </button>
                </div>
              </div>
              <MiniTrendChart items={timeTrendItems} mode={timeTrendMode} />

              {timeView.topHours.length > 0 && (
                <>
                  <div className="ssTimeBodyHeader">Top hours</div>
                  <div className="ssTimeHours">
                    {timeView.topHours.map((hour) => (
                      <div key={hour.label} className="ssTimeHourRow">
                        <span className="ssTimeHourLabel">{hour.label}</span>
                        <span className="ssTimeHourCount">{hour.count} solves</span>
                        <span className="ssTimeHourMean">{formatStatTime(hour.mean)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="ssTimeSide">
              <MetaStat label="Days" value={formatCount(timeView.activeDays)} />
              <MetaStat label="Busiest Day" value={timeView.busiestDay} />
              <div className="ssSingleRow">
                <div className="ssSingleLabel">Single</div>
                <div className="ssSingleValues">
                  <StatValueButton
                    onClick={() =>
                      onStatSelect?.({
                        scope: "current",
                        kind: "single",
                        metricKey: "single",
                        label: "Single",
                        variant: "best",
                        value: timeView.bestSingle,
                      })
                    }
                    disabled={timeView.bestSingle == null}
                  >
                    <span className="ssMetricValue ssMetricValue--best">
                      {formatStatTime(timeView.bestSingle, { average: false })}
                    </span>
                  </StatValueButton>
                  <StatValueButton
                    onClick={() =>
                      onStatSelect?.({
                        scope: "current",
                        kind: "single",
                        metricKey: "single",
                        label: "Single",
                        variant: "worst",
                        value: timeView.worstSingle,
                      })
                    }
                    disabled={timeView.worstSingle == null}
                  >
                    <span className="ssMetricValue ssMetricValue--worst">
                      {formatStatTime(timeView.worstSingle, { average: false })}
                    </span>
                  </StatValueButton>
                </div>
              </div>

              <div className="ssTopMetaRow">
                <MetaStat label="Mean" value={formatStatTime(timeView.mean)} tone="accent" stacked />
                <MetaStat label="Median" value={formatStatTime(timeView.median)} tone="accent" stacked />
                <MetaStat label="σ" value={formatStatTime(timeView.stdDev)} tone="accent" stacked />
              </div>

              <div className="ssMetaGrid">
                <div className="ssMetaColumn">
                  <MetaStat label="Active Hours" value={formatCount(timeView.activeHours)} tone="lime" />
                  <MetaStat label="Busiest Hour" value={timeView.busiestHour} tone="teal" />
                </div>
                <div className="ssMetaColumn">
                  <MetaStat label="Fastest Hour" value={timeView.fastestHour} tone="blue" />
                  <MetaStat label="DNF Count" value={formatCount(timeView.dnfCount)} tone="danger" />
                </div>
              </div>

              <div className="ssMetaGrid">
                <div className="ssMetaColumn">
                  <MetaStat label="Day Span" value={formatDurationMs(timeView.spanMs)} tone="blue" />
                </div>
                <div className="ssMetaColumn">
                  <MetaStat label="Sum" value={formatDurationMs(timeView.sum)} tone="blue" />
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="statsSummaryEmpty">No solves available for the selected day</div>
        )
      ) : (
        <>
          {compareView && (
            <div className="ssCompareStrip">
              <div className="ssCompareStripHeader">Compare</div>
              <div className="ssCompareStripGrid">
                <div className="ssComparePill">
                  <span className="ssComparePillLabel">{formatCompareLabel(compareSummary.primaryLabel)}</span>
                  <span className="ssComparePillValue">{formatCount(view?.solveCount)}</span>
                  <span className="ssComparePillMeta">
                    {formatStatTime(view?.single?.best, { average: false })} best
                  </span>
                </div>
                <div className="ssComparePill">
                  <span className="ssComparePillLabel">{formatCompareLabel(compareSummary.compareLabel)}</span>
                  <span className="ssComparePillValue">{formatCount(compareView?.solveCount)}</span>
                  <span className="ssComparePillMeta">
                    {formatStatTime(compareView?.single?.best, { average: false })} best
                  </span>
                </div>
                <div className="ssCompareMiniStat">
                  <span className="ssCompareMiniLabel">AO5</span>
                  <span className="ssCompareMiniValue">
                    {formatStatTime(view?.metrics?.ao5?.best)} / {formatStatTime(compareView?.metrics?.ao5?.best)}
                  </span>
                </div>
                <div className="ssCompareMiniStat">
                  <span className="ssCompareMiniLabel">Mean</span>
                  <span className="ssCompareMiniValue">
                    {formatStatTime(view?.mean)} / {formatStatTime(compareView?.mean)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {isTileLayout ? (
            <div className="ssViewCount">
              <ViewCount count={view?.solveCount} total={scopeSolveTotal} />
              <ViewRanges dateRange={view?.dateRange} indexRange={view?.indexRange} />
              {Array.isArray(selectedTagPills) && selectedTagPills.length ? (
                <div className="ssViewTagList">
                  {selectedTagPills.map((tag) => (
                    <span
                      key={`${tag.field || "tag"}-${tag.value || ""}`}
                      className="ssOverallTagPill"
                      style={{
                        "--ss-tag-color": tag.color || "#2EC4B6",
                        "--ss-tag-border": tag.color || "#2EC4B6",
                        "--ss-tag-bg": `${tag.color || "#2EC4B6"}22`,
                      }}
                      title={`${tag.label || tag.field || "Tag"}: ${tag.value || ""}`}
                    >
                      <span className="ssOverallTagPillIconWrap" aria-hidden="true">
                        <img src={tagBadge} alt="" className="ssOverallTagPillIcon" />
                      </span>
                      <span className="ssOverallTagPillText">{tag.value}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className={`ssViewBody ${isTileLayout ? "ssViewBody--tile" : ""}`}>
            {isTileLayout ? (
              <div className="ssCurrentTileLayout">
                <div className="ssCurrentTileLead">
                  <div className="ssCurrentTileTopRow">
                    <SummaryMetricTile
                      label="Single"
                      metricKey="single"
                      best={view?.single?.best}
                      worst={view?.single?.worst}
                      average={false}
                      scope="current"
                      summarySource={summarySource}
                      onStatSelect={onStatSelect}
                    />
                    <SummaryMetricTile
                      label="AO5"
                      metricKey="ao5"
                      best={view?.metrics?.ao5?.best}
                      worst={view?.metrics?.ao5?.worst}
                      scope="current"
                      summarySource={summarySource}
                      onStatSelect={onStatSelect}
                    />
                    <SummaryMetricTile
                      label="AO12"
                      metricKey="ao12"
                      best={view?.metrics?.ao12?.best}
                      worst={view?.metrics?.ao12?.worst}
                      scope="current"
                      summarySource={summarySource}
                      onStatSelect={onStatSelect}
                    />
                  </div>
                </div>

                <div className="ssCurrentTileMeta">
                  <div className="ssTopMetaRow">
                    <MetaStat label="Mean" value={formatStatTime(view?.mean)} tone="accent" stacked />
                    <MetaStat label="Median" value={formatStatTime(view?.median)} tone="accent" stacked />
                    <MetaStat label="σ" value={formatStatTime(view?.stdDev)} tone="accent" stacked />
                  </div>

                  <div className="ssMetaGrid ssMetaGrid--currentRow">
                    <MetaStat label="+2 Count" value={formatCount(view?.plus2Count)} tone="lime" />
                    <MetaStat label="DNF Count" value={formatCount(view?.dnfCount)} tone="danger" />
                  </div>

                  <div className="ssMetaGrid ssMetaGrid--currentRow">
                    <MetaStat label="+2 Best" value={formatPlus2Time(view?.plus2Best)} tone="teal" />
                    <MetaStat label="Sum" value={formatDurationMs(view?.sum)} tone="blue" />
                  </div>
                </div>

                <div className="ssMetricTileGrid">
                  <SummaryMetricTile
                    label="MO3"
                    metricKey="mo3"
                    best={view?.metrics?.mo3?.best}
                    worst={view?.metrics?.mo3?.worst}
                    scope="current"
                    summarySource={summarySource}
                    onStatSelect={onStatSelect}
                  />
                  <SummaryMetricTile
                    label="AO25"
                    metricKey="ao25"
                    best={view?.metrics?.ao25?.best}
                    worst={view?.metrics?.ao25?.worst}
                    scope="current"
                    summarySource={summarySource}
                    onStatSelect={onStatSelect}
                  />
                  <SummaryMetricTile
                    label="AO50"
                    metricKey="ao50"
                    best={view?.metrics?.ao50?.best}
                    worst={view?.metrics?.ao50?.worst}
                    scope="current"
                    summarySource={summarySource}
                    onStatSelect={onStatSelect}
                  />
                  <SummaryMetricTile
                    label="AO100"
                    metricKey="ao100"
                    best={view?.metrics?.ao100?.best}
                    worst={view?.metrics?.ao100?.worst}
                    scope="current"
                    summarySource={summarySource}
                    onStatSelect={onStatSelect}
                  />
                  <SummaryMetricTile
                    label="AO1000"
                    metricKey="ao1000"
                    best={view?.metrics?.ao1000?.best}
                    worst={view?.metrics?.ao1000?.worst}
                    scope="current"
                    summarySource={summarySource}
                    onStatSelect={onStatSelect}
                  />
                </div>
              </div>
            ) : (
              <SharedSummaryGrid
                scope="current"
                summarySource={summarySource}
                onStatSelect={onStatSelect}
                metricTones={summaryTones?.metrics || null}
                left={
                  <>
                    <ViewCount count={view?.solveCount} total={scopeSolveTotal} />
                    <ViewRanges dateRange={view?.dateRange} indexRange={view?.indexRange} />
                  </>
                }
                metricValues={{
                  single: { best: view?.single?.best, worst: view?.single?.worst },
                  mo3: { best: view?.metrics?.mo3?.best, worst: view?.metrics?.mo3?.worst },
                  ao5: { best: view?.metrics?.ao5?.best, worst: view?.metrics?.ao5?.worst },
                  ao12: { best: view?.metrics?.ao12?.best, worst: view?.metrics?.ao12?.worst },
                  ao25: { best: view?.metrics?.ao25?.best, worst: view?.metrics?.ao25?.worst },
                  ao50: { best: view?.metrics?.ao50?.best, worst: view?.metrics?.ao50?.worst },
                  ao100: { best: view?.metrics?.ao100?.best, worst: view?.metrics?.ao100?.worst },
                  ao1000: { best: view?.metrics?.ao1000?.best, worst: view?.metrics?.ao1000?.worst },
                }}
                solveCount={view?.solveCount}
                metaRows={[
                  {
                    label: "Mean",
                    value: formatStatTime(view?.mean),
                    tone: "ssMetricValue--current",
                    style: summaryTones
                      ? { color: summaryTones.mean }
                      : currentMeanColor
                        ? { color: currentMeanColor }
                        : undefined,
                  },
                  // Day buckets don't store a median.
                  view?.median != null && {
                    label: "Med",
                    value: formatStatTime(view.median),
                    tone: "ssMetricValue--current",
                    style: summaryTones
                      ? { color: summaryTones.median }
                      : currentMedianColor
                        ? { color: currentMedianColor }
                        : undefined,
                  },
                  { label: "SD", value: formatStatTime(view?.stdDev), tone: "ssMetricValue--strict" },
                ].filter(Boolean)}
                extraRows={[
                  buildPlus2Row(view?.plus2Count, view?.plus2Best, { scope: "current", summarySource, onStatSelect }),
                  { label: "DNF Count", value: formatCount(view?.dnfCount), tone: "ssMetricValue--worst" },
                  { label: "Sum", value: formatDurationMs(view?.sum), tone: "ssMetricValue--current" },
                ]}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
});

// Lower time wins; DNF loses to any time. Null when either side has nothing.
function pickCompareWinner(aValue, bValue) {
  const rank = (value) => {
    if (value === "DNF") return Infinity;
    const ms = Number(value);
    return value == null || value === "" || !Number.isFinite(ms) ? null : ms;
  };
  const a = rank(aValue);
  const b = rank(bValue);
  if (a == null || b == null || a === b) return null;
  return a < b ? "a" : "b";
}

function getCompareMetricValue(view, key, variant = "best") {
  if (!view) return null;
  return key === "single" ? view.single?.[variant] ?? null : view.metrics?.[key]?.[variant] ?? null;
}

// The shared summary grid, with wider stat columns on the right: each of their
// rows holds A's value and B's side by side.
function getCompareSummaryGridTemplate(metricCount) {
  const safeMetricCount = Math.max(1, Number(metricCount) || 0);
  return [
    "156px",
    ...Array.from({ length: safeMetricCount }, () => "minmax(92px, 108px)"),
    "minmax(0, 0.5fr)",
    "minmax(150px, 176px)",
    "minmax(214px, 260px)",
  ].join(" ");
}

function CompareMetricValue({ value, color, average, dim, worst = false, onClick }) {
  return (
    <div
      className={`ssTileMetricValueBlock ssCompareValueBlock ${worst ? "ssCompareValueBlock--worst" : ""} ${
        dim ? "is-behind" : ""
      }`}
    >
      <StatValueButton onClick={onClick} disabled={worst && value == null}>
        <div className="ssTileMetricValue ssCompareValue" style={{ color }}>
          <span>{worst ? formatWorstTime(value, { average }) : formatStatTime(value, { average })}</span>
        </div>
      </StatValueButton>
    </div>
  );
}

function CompareMetaColumn({ rows, lines = 3 }) {
  return (
    <div className="ssSharedMetricColumn ssSharedMetricColumn--meta ssCompareMetaColumn">
      {/* One grid for the whole column (label | A | B) so A's and B's values
          line up from row to row. */}
      <div className="ssCompareMetaGrid" style={{ gridTemplateRows: `repeat(${lines}, 1fr)` }}>
        {rows.map((row) => (
          <React.Fragment key={row.label}>
            <span className="ssSharedMetaLabel">{row.label}</span>
            <span
              className={`ssSharedMetaValue ssCompareMetaValue ${row.winner === "b" ? "is-behind" : ""}`}
              style={{ color: row.colors.a }}
            >
              {row.a}
            </span>
            <span
              className={`ssSharedMetaValue ssCompareMetaValue ${row.winner === "a" ? "is-behind" : ""}`}
              style={{ color: row.colors.b }}
            >
              {row.b}
            </span>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

function CompareLeadSide({ letter, view, total, color, onOpen }) {
  const body = (
    <>
      <div className="ssCompareLeadCount" style={{ color }}>
        <span className="ssCompareLeadLetter">
          {letter}
        </span>
        {formatCount(view?.solveCount)}
        {Number(total) > Number(view?.solveCount || 0) ? (
          <span className="ssViewCountTotal"> / {formatCount(Number(total))}</span>
        ) : null}
      </div>
      <div className="ssViewMeta ssViewMeta--date">{view?.dateRange || "—"}</div>
      {view?.indexRange ? <div className="ssViewMeta ssViewMeta--range">{view.indexRange}</div> : null}
    </>
  );
  if (typeof onOpen !== "function") return <div className="ssCompareLeadSide">{body}</div>;
  return (
    <button
      type="button"
      className="ssCompareLeadSide"
      data-interactive="summary-side"
      title={`Open group ${letter}'s summary`}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {body}
    </button>
  );
}

// Stat groups A and B in one summary row: every stat shows A's value on top in
// A's color and B's below in B's, the slower of the two dimmed.
export const StatsSummaryCompare = React.memo(function StatsSummaryCompare({
  a,
  b,
  onStatSelect,
  onSideOpen,
  loading = false,
}) {
  const viewA = useCurrentViewSummary({
    solves: a?.solves || EMPTY_SOLVES,
    // null hides the range (real numbers unknown); only a missing offset means 0.
    solveIndexOffset: a?.solveIndexOffset === undefined ? 0 : a.solveIndexOffset,
    bucketSummary: a?.bucketSummary || null,
    bucketItems: a?.bucketItems || EMPTY_SOLVES,
    overallStats: a?.overallStats || null,
    overallSolves: a?.overallSolves || EMPTY_SOLVES,
    allowOverallDerived: a?.allowOverallDerived !== false,
  });
  const viewB = useCurrentViewSummary({
    solves: b?.solves || EMPTY_SOLVES,
    // null hides the range (real numbers unknown); only a missing offset means 0.
    solveIndexOffset: b?.solveIndexOffset === undefined ? 0 : b.solveIndexOffset,
    bucketSummary: b?.bucketSummary || null,
    bucketItems: b?.bucketItems || EMPTY_SOLVES,
    overallStats: b?.overallStats || null,
    overallSolves: b?.overallSolves || EMPTY_SOLVES,
    allowOverallDerived: b?.allowOverallDerived !== false,
  });
  const colorA = a?.color || "#50B6FF";
  const colorB = b?.color || "#7c8cff";
  const columnSolveCount = Math.max(Number(viewA?.solveCount || 0), Number(viewB?.solveCount || 0));
  const visibleColumns = useMemo(
    () => getVisibleSharedMetricColumns(null, columnSolveCount || null),
    [columnSolveCount]
  );
  const gridTemplateColumns = useMemo(
    () => getCompareSummaryGridTemplate(visibleColumns.length),
    [visibleColumns.length]
  );

  if (!viewA && !viewB) {
    return (
      <section className={`ssCard ssCard--view ${loading ? "is-loading" : ""}`} aria-busy={loading}>
        <div className="statsSummaryEmpty">No solves available</div>
      </section>
    );
  }

  const select = (source, column, value, variant = "best") => {
    if (typeof onStatSelect !== "function") return null;
    return () =>
      onStatSelect({
        source,
        scope: "current",
        kind: column.key === "single" ? "single" : "window",
        metricKey: column.key,
        label: column.label,
        variant,
        value,
      });
  };
  const colors = { a: colorA, b: colorB };
  const timeRow = (label, aValue, bValue) => ({
    label,
    a: formatStatTime(aValue),
    b: formatStatTime(bValue),
    winner: pickCompareWinner(aValue, bValue),
    colors,
  });
  const plainRow = (label, aText, bText) => ({ label, a: aText, b: bText, winner: null, colors });

  return (
    <section
      className={`ssCard ssCard--view ssCard--viewRow ssCard--compare ${loading ? "is-loading" : ""}`}
      aria-busy={loading}
    >
      <div className="ssViewBody">
        <div
          className="ssSharedSummaryGrid ssSharedSummaryGrid--current"
          style={{
            "--ss-shared-grid-columns": gridTemplateColumns,
            ...getMetricFitVars(
              visibleColumns.length,
              visibleColumns.flatMap(({ key }) =>
                [viewA, viewB].flatMap((view) => [
                  getCompareMetricValue(view, key),
                  getCompareMetricValue(view, key, "worst"),
                ])
              )
            ),
          }}
        >
          <div className="ssSharedSummaryLead ssCompareLead">
            {/* Fills the header row, so A sits beside A's values and B beside B's. */}
            <div className="ssCompareLeadHeader" aria-hidden="true" />
            <CompareLeadSide
              letter="A"
              view={viewA}
              total={a?.scopeSolveTotal}
              color={colorA}
              onOpen={onSideOpen ? () => onSideOpen("primary") : null}
            />
            <CompareLeadSide
              letter="B"
              view={viewB}
              total={b?.scopeSolveTotal}
              color={colorB}
              onOpen={onSideOpen ? () => onSideOpen("compare") : null}
            />
          </div>
          {visibleColumns.map((column) => {
            const { prefix, value: number, single } = formatTileMetricParts(column.label);
            const aValue = getCompareMetricValue(viewA, column.key);
            const bValue = getCompareMetricValue(viewB, column.key);
            const aWorst = getCompareMetricValue(viewA, column.key, "worst");
            const bWorst = getCompareMetricValue(viewB, column.key, "worst");
            const winner = pickCompareWinner(aValue, bValue);
            return (
              <div
                key={column.key}
                className={`ssSharedMetricColumn ssCompareMetricColumn${
                  column.key === "single" ? " ssSharedMetricColumn--singleMetric" : " ssSharedMetricColumn--ao"
                }`}
              >
                {single ? (
                  <div className="ssSharedColumnTitle ssSharedColumnTitle--single">Single</div>
                ) : (
                  <div className="ssMetricTileHeader ssSharedMetricHeader">
                    <span className="ssMetricTilePrefix">{prefix}</span>
                    <span
                      className={`ssMetricTileNumber ssSharedMetricNumber${
                        number === "100" || number === "1000" ? " ssSharedMetricNumber--wide" : ""
                      }`}
                    >
                      {number}
                    </span>
                  </div>
                )}
                <div className="ssSharedMetricStack ssCompareMetricStack">
                  <div className="ssCompareMetricSide">
                    <CompareMetricValue
                      value={aValue}
                      color={colorA}
                      average={column.average}
                      dim={winner === "b"}
                      onClick={select("primary", column, aValue)}
                    />
                    <CompareMetricValue
                      worst
                      value={aWorst}
                      color={colorA}
                      average={column.average}
                      onClick={select("primary", column, aWorst, "worst")}
                    />
                  </div>
                  <div className="ssCompareMetricSide">
                    <CompareMetricValue
                      value={bValue}
                      color={colorB}
                      average={column.average}
                      dim={winner === "a"}
                      onClick={select("compare", column, bValue)}
                    />
                    <CompareMetricValue
                      worst
                      value={bWorst}
                      color={colorB}
                      average={column.average}
                      onClick={select("compare", column, bWorst, "worst")}
                    />
                  </div>
                </div>
              </div>
            );
          })}
          <div className="ssSharedSummarySpacer" aria-hidden="true" />
          <div className="ssCompareMetaGroup">
            <CompareMetaColumn
              rows={[
                timeRow("Mean", viewA?.mean, viewB?.mean),
                (viewA?.median != null || viewB?.median != null) && timeRow("Med", viewA?.median, viewB?.median),
                plainRow("SD", formatStatTime(viewA?.stdDev), formatStatTime(viewB?.stdDev)),
              ].filter(Boolean)}
            />
            <CompareMetaColumn
              rows={[
                plainRow("+2 Count", formatCount(viewA?.plus2Count), formatCount(viewB?.plus2Count)),
                plainRow("DNF Count", formatCount(viewA?.dnfCount), formatCount(viewB?.dnfCount)),
                plainRow("Sum", formatDurationMs(viewA?.sum), formatDurationMs(viewB?.sum)),
              ]}
            />
          </div>
        </div>
      </div>
    </section>
  );
});

export const StatsSummaryOverall = React.memo(function StatsSummaryOverall({
  solves,
  overallSolves = [],
  overallStats,
  allowOverallDerived = true,
  mode = "session",
  selectedEvent,
  selectedSession,
  selectedTagLabel = "",
  selectedTagPills = [],
  summarySource = "primary",
  loadedSolveCount = null,
  solveIndexOffset = 0,
  onStatSelect,
  compareSummary = null,
  profileColor = "#50B6FF",
  loading = false,
  showWorstOverview = true,
}) {
  const { view, overall } = useStatsSummaryData({
    solves,
    overallSolves,
    overallStats,
    allowOverallDerived,
    selectedEvent,
    selectedSession,
    selectedTagLabel,
    loadedSolveCount,
    solveIndexOffset,
  });
  const compareOverall = useMemo(
    () => buildOverallDerived(compareSummary?.overallSolves || compareSummary?.solves || []),
    [compareSummary?.overallSolves, compareSummary?.solves]
  );
  const overallDateRangeToPresent = useMemo(
    () =>
      formatDateRangeToPresent({
        firstAt: overall?.firstSolveAt || overallStats?.FirstSolveAt || null,
        fallbackSolves: overallSolves,
      }),
    [overall?.firstSolveAt, overallSolves, overallStats?.FirstSolveAt]
  );
  const resolvedProfileColor = normalizeHexColor(profileColor, "#50B6FF");
  const currentVisibleMetricCount = useMemo(
    () =>
      getVisibleSharedMetricColumns(
        {
          single: { best: view?.single?.best, worst: view?.single?.worst },
          mo3: { best: view?.metrics?.mo3?.best, worst: view?.metrics?.mo3?.worst },
          ao5: { best: view?.metrics?.ao5?.best, worst: view?.metrics?.ao5?.worst },
          ao12: { best: view?.metrics?.ao12?.best, worst: view?.metrics?.ao12?.worst },
          ao25: { best: view?.metrics?.ao25?.best, worst: view?.metrics?.ao25?.worst },
          ao50: { best: view?.metrics?.ao50?.best, worst: view?.metrics?.ao50?.worst },
          ao100: { best: view?.metrics?.ao100?.best, worst: view?.metrics?.ao100?.worst },
          ao1000: { best: view?.metrics?.ao1000?.best, worst: view?.metrics?.ao1000?.worst },
        },
        view?.solveCount
      ).length,
    [view]
  );
  const overallMetricValues = useMemo(
    () => ({
      single: { best: overall.single, worst: showWorstOverview ? overall.singleWorst : null },
      mo3: { best: overall.mo3, worst: showWorstOverview ? overall.mo3Worst : null },
      ao5: { best: overall.ao5, worst: showWorstOverview ? overall.ao5Worst : null },
      ao12: { best: overall.ao12, worst: showWorstOverview ? overall.ao12Worst : null },
      ao25: { best: overall.ao25, worst: null },
      ao50: { best: overall.ao50, worst: null },
      ao100: { best: overall.ao100, worst: null },
      ao1000: { best: overall.ao1000, worst: null },
    }),
    [overall, showWorstOverview]
  );
  const overallVisibleMetricCount = useMemo(
    () => getVisibleSharedMetricColumns(overallMetricValues, overall.solveCountTotal).length,
    [overallMetricValues, overall.solveCountTotal]
  );
  const showOverallMetricHeaders = overallVisibleMetricCount !== currentVisibleMetricCount;
  const overallCardStyle = useMemo(
    () => ({
      background: `var(--stats-container-force-bg, ${withAlpha(resolvedProfileColor, 0.13)})`,
      "--ss-card-border": `var(--stats-container-force-border, ${withAlpha(resolvedProfileColor, 0.3)})`,
      "--ss-card-border-hover": `var(--stats-container-force-border-hover, ${withAlpha(resolvedProfileColor, 0.65)})`,
      boxShadow: `inset 0 1px 0 var(--stats-container-force-bg, ${withAlpha(resolvedProfileColor, 0.18)})`,
    }),
    [resolvedProfileColor]
  );

  if (mode === "all-events") {
    return null;
  }

  if (!view && !overallStats && !overallSolves?.length) {
    return (
      <section className={`ssCard ssCard--overall ${loading ? "is-loading" : ""}`} style={overallCardStyle} aria-busy={loading}>
        <div className="statsSummaryEmpty">No solves available</div>
      </section>
    );
  }

  return (
    <section className={`ssCard ssCard--overall ${loading ? "is-loading" : ""}`} style={overallCardStyle} aria-busy={loading}>
      {compareOverall && (
        <div className="ssOverallCompare">
          <div className="ssComparePill">
            <span className="ssComparePillLabel">{formatCompareLabel(compareSummary.primaryLabel)}</span>
            <span className="ssComparePillValue">{formatCount(overall.solveCountTotal)}</span>
            <span className="ssComparePillMeta">
              {formatStatTime(overall.single, { average: false })} best
            </span>
          </div>
          <div className="ssComparePill">
            <span className="ssComparePillLabel">{formatCompareLabel(compareSummary.compareLabel)}</span>
            <span className="ssComparePillValue">{formatCount(compareOverall.solveCountTotal)}</span>
            <span className="ssComparePillMeta">
              {formatStatTime(compareOverall.single, { average: false })} best
            </span>
          </div>
        </div>
      )}

      <div className="ssOverallBody">
        <SharedSummaryGrid
          scope="overall"
          variant="overall"
          showMetricHeaders={showOverallMetricHeaders}
          summarySource={summarySource}
          onStatSelect={onStatSelect}
          left={
            <div className="ssOverviewLead">
              <div className="ssOverviewLeadTitle">Overview</div>
              <div className="ssOverviewLeadCount">{formatCount(overall.solveCountTotal)} solves</div>
              <div className="ssOverviewLeadMeta">{overallDateRangeToPresent}</div>
              {Array.isArray(selectedTagPills) && selectedTagPills.length ? (
                <span className="ssOverallTagList ssOverviewTagList">
                  {selectedTagPills.map((tag) => (
                    <span
                      key={`${tag.field || "tag"}-${tag.value || ""}`}
                      className="ssOverallTagPill"
                      style={{
                        "--ss-tag-color": tag.color || "#2EC4B6",
                        "--ss-tag-border": tag.color || "#2EC4B6",
                        "--ss-tag-bg": `${tag.color || "#2EC4B6"}22`,
                      }}
                      title={`${tag.label || tag.field || "Tag"}: ${tag.value || ""}`}
                    >
                      <span className="ssOverallTagPillIconWrap" aria-hidden="true">
                        <img src={tagBadge} alt="" className="ssOverallTagPillIcon" />
                      </span>
                      <span className="ssOverallTagPillText">{tag.value}</span>
                    </span>
                  ))}
                </span>
              ) : null}
            </div>
          }
          metricValues={overallMetricValues}
          solveCount={overall.solveCountTotal}
          metaRows={[
            { label: "Mean", value: formatStatTime(overall.mean), tone: "ssMetricValue--strict" },
            { label: "Med", value: formatStatTime(overall.median), tone: "ssMetricValue--strict" },
            { label: "DNF #", value: formatCount(overall.dnfCount), tone: "ssMetricValue--worst" },
          ]}
          extraRows={[
            buildPlus2Row(overall.plus2Count, overall.plus2Best, { scope: "overall", summarySource, onStatSelect }),
            { label: "Sum", value: formatDurationMs(overall.sum), tone: "ssMetricValue--current" },
          ]}
        />
      </div>
    </section>
  );
});

const OVERVIEW_MINI_METRICS = [
  { key: "single", label: "Single", average: false },
  { key: "ao5", label: "AO5" },
  { key: "ao12", label: "AO12" },
  { key: "ao25", label: "AO25" },
  { key: "ao50", label: "AO50" },
  { key: "ao100", label: "AO100" },
  { key: "ao1000", label: "AO1000" },
];

const OVERVIEW_MINI_NO_SOLVES = [];

export const StatsSummaryOverviewMini = React.memo(function StatsSummaryOverviewMini({
  overallSolves = [],
  overallStats,
  allowOverallDerived = true,
  profileColor = "#50B6FF",
  active = false,
  disabled = false,
  loading = false,
  onClick,
}) {
  const { overall } = useStatsSummaryData({
    solves: OVERVIEW_MINI_NO_SOLVES,
    overallSolves,
    overallStats,
    allowOverallDerived,
  });
  const resolvedProfileColor = normalizeHexColor(profileColor, "#50B6FF");
  const cardStyle = useMemo(
    () => ({
      // The selected view is always filled in, even with the top bar's fill setting off.
      // Keep in step with .statsScopeRow.is-selected.
      background: active
        ? withAlpha(resolvedProfileColor, 0.36)
        : `var(--stats-overview-mini-bg, ${withAlpha(resolvedProfileColor, 0.13)})`,
      // Match the stat cards' border (container color mode) unless active.
      "--ss-mini-border": active
        ? withAlpha(resolvedProfileColor, 1)
        : `var(--stats-container-force-border, ${withAlpha(resolvedProfileColor, 0.3)})`,
      "--ss-mini-border-hover": active
        ? withAlpha(resolvedProfileColor, 1)
        : `var(--stats-container-force-border-hover, ${withAlpha(resolvedProfileColor, 0.65)})`,
      boxShadow: `inset 0 1px 0 ${withAlpha(resolvedProfileColor, 0.18)}`,
    }),
    [active, resolvedProfileColor]
  );

  return (
    <button
      type="button"
      className={`ssOverviewMini ${active ? "is-active" : ""} ${loading ? "is-loading" : ""}`}
      style={cardStyle}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-busy={loading}
      title="Open overview"
    >
      <span className="ssOverviewMiniCell ssOverviewMiniCell--lead">
        <span className="ssOverviewMiniLabel">Overview</span>
        <span className="ssOverviewMiniValue">{formatCount(overall.solveCountTotal)} solves</span>
      </span>
      <span className="ssOverviewMiniCell">
        <span className="ssOverviewMiniLabel">Mean</span>
        <span className="ssOverviewMiniValue">{formatStatTime(overall.mean)}</span>
      </span>
      {OVERVIEW_MINI_METRICS.filter(
        // Leaves out averages the scope is too short for; all show until the count loads.
        (metric) => !overall.solveCountTotal || hasEnoughSolvesForMetric(metric.key, overall.solveCountTotal)
      ).map((metric) => (
        <span key={metric.key} className="ssOverviewMiniCell">
          <span className="ssOverviewMiniLabel">{metric.label}</span>
          <span className="ssOverviewMiniValue">
            {formatStatTime(overall[metric.key], { average: metric.average !== false })}
          </span>
        </span>
      ))}
    </button>
  );
});

function StatsSummary(props) {
  const isRowLayout = (props.summaryLayout || "row") === "row";
  const showBucketOverviewOnly =
    props.mode !== "all-events" &&
    props.viewMode !== "time" &&
    props.overviewOnly === true;

  if (props.mode === "all-events") {
    return <StatsSummaryCurrent {...props} />;
  }

  if (showBucketOverviewOnly) {
    return (
      <div className={`statsSummaryShell ${isRowLayout ? "statsSummaryShell--stacked" : ""}`}>
        <StatsSummaryCurrent {...props} overviewTone profileColor={props.profileColor} />
      </div>
    );
  }

  return (
    <div className={`statsSummaryShell ${isRowLayout ? "statsSummaryShell--stacked" : ""}`}>
      <StatsSummaryCurrent {...props} />
      {props.hideOverall ? null : <StatsSummaryOverall {...props} />}
    </div>
  );
}

export default React.memo(StatsSummary);
