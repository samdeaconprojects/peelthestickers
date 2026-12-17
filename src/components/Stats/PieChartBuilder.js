import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import "./Stats.css";

const BASE_VIEWBOX_SIZE = 220;
const CALLOUT_VIEWBOX_SIZE = 320;
const CENTER_RADIUS = 42;
const CALLOUT_SIDE_ELBOW_OFFSET = 10;
const CALLOUT_MIN_GAP = 28;
const CALLOUT_TOP_BOUND = 22;
const CALLOUT_BOTTOM_BOUND = CALLOUT_VIEWBOX_SIZE - 22;
const CALLOUT_CHART_CLEARANCE = 16;
const CALLOUT_TEXT_VERTICAL_SPREAD = 54;
const CALLOUT_TEXT_SIDE_PAD = 8;
// The one-line label sits on the leader's row, so it starts a little past the
// line's end rather than touching it.
const CALLOUT_LINE_TEXT_GAP = 3;
const CALLOUT_NAME_SIDE_OFFSET = 36;
// Rough width of one character of the small callout text (7px in the tag view),
// used for the first paint before the stats text has been measured.
const CALLOUT_SECONDARY_CHAR_WIDTH = 3.4;
const CALLOUT_NAME_GAP = 7;
// Half the height of a label block, used to keep the whole block — not just
// its centre row — clear of the ring.
const CALLOUT_TEXT_HALF_HEIGHT = 12;
// Optional labels need this many label-rows of room before they're shown.
const CALLOUT_SPACING_FACTOR = 1.6;
// Room kept between the widest label and the edge of the fitted viewBox.
const CALLOUT_VIEWBOX_PAD = 6;
const DEFAULT_BOLD_PIE_PALETTE = [
  "#50B6FF",
  "#FB596D",
  "#FFB044",
  "#2EC4B6",
  "#FFE863",
  "#8B7DFF",
];

// Colours the app already uses for penalties; clean solves keep the palette colour.
export const PENALTY_SLICE_COLORS = { "+2": "#FFE863", DNF: "#FB596D" };

// Thinner outlines as the chart gets crowded so narrow slices stay readable.
export function getPieSliceStrokeWidth(sliceCount) {
  if (sliceCount <= 8) return 4;
  if (sliceCount <= 14) return 3;
  return 2.25;
}

function normalizeCalloutLines(entry, percent) {
  if (Array.isArray(entry?.calloutLines) && entry.calloutLines.length) {
    return entry.calloutLines.map((line) => String(line));
  }
  const count = entry?.value || 0;
  return [`${count} ${count === 1 ? "solve" : "solves"}`, `${percent}%`];
}

// Everything after the name shares one line: "Avg 8.83 · 30 solves". The
// first part (the average) is drawn in the slice's colour.
function splitCalloutStats(lines) {
  const [lead = "", ...rest] = lines
    .slice(1)
    .map((line) => String(line || "").trim())
    .filter(Boolean);
  return { lead, rest: rest.join(" · ") };
}

// Spreads label rows apart around their preferred positions (rather than only
// pushing later ones down), then keeps the stack inside the vertical bounds.
function distributeCalloutPositions(callouts) {
  if (!callouts.length) return [];

  const sorted = [...callouts].sort((a, b) => a.textY - b.textY);
  const ys = sorted.map((callout) => callout.textY);
  // With more labels than fit at full spacing (every label shown on a crowded
  // chart), squeeze the rows so the stack still stays inside the chart.
  const gap =
    ys.length > 1
      ? Math.min(CALLOUT_MIN_GAP, (CALLOUT_BOTTOM_BOUND - CALLOUT_TOP_BOUND) / (ys.length - 1))
      : CALLOUT_MIN_GAP;

  for (let pass = 0; pass < 80; pass += 1) {
    let moved = false;
    for (let index = 0; index < ys.length - 1; index += 1) {
      const deficit = gap - (ys[index + 1] - ys[index]);
      if (deficit > 0.01) {
        ys[index] -= deficit / 2;
        ys[index + 1] += deficit / 2;
        moved = true;
      }
    }
    if (!moved) break;
  }

  ys[ys.length - 1] = Math.min(ys[ys.length - 1], CALLOUT_BOTTOM_BOUND);
  for (let index = ys.length - 2; index >= 0; index -= 1) {
    ys[index] = Math.min(ys[index], ys[index + 1] - gap);
  }
  ys[0] = Math.max(ys[0], CALLOUT_TOP_BOUND);
  for (let index = 1; index < ys.length; index += 1) {
    ys[index] = Math.max(ys[index], ys[index - 1] + gap);
  }

  return sorted.map((callout, index) => ({ ...callout, textY: ys[index] }));
}

// Each label hugs the outside of the chart at its own row: the elbow sits just
// past the circle's edge at that height, so text never lands on the slices.
function resolveCalloutSideLayout(callouts, direction, chartCenter, chartRadius, measuredStatsWidth) {
  const clearRadius = chartRadius + CALLOUT_CHART_CLEARANCE;
  // Names sit a fixed gap past the widest stats line on this side.
  const statsChars = callouts.reduce(
    (max, callout) =>
      Math.max(max, callout.stats.lead.length + (callout.stats.rest ? callout.stats.rest.length + 3 : 0)),
    0
  );
  const statsWidth =
    measuredStatsWidth > 0 ? measuredStatsWidth : statsChars * CALLOUT_SECONDARY_CHAR_WIDTH;
  const nameOffset = Math.max(CALLOUT_NAME_SIDE_OFFSET, statsWidth + CALLOUT_NAME_GAP);

  return distributeCalloutPositions(callouts).map((callout) => {
    const dy = Math.max(0, Math.abs(callout.textY - chartCenter) - CALLOUT_TEXT_HALF_HEIGHT);
    const halfWidth = dy < clearRadius ? Math.sqrt(clearRadius * clearRadius - dy * dy) : 0;
    const clearX = chartCenter + direction * halfWidth;
    const leadX = chartCenter + clearRadius * callout.cosAngle;
    const leadY = chartCenter + clearRadius * callout.sinAngle;
    const elbowX =
      direction < 0
        ? Math.min(clearX, leadX - CALLOUT_SIDE_ELBOW_OFFSET)
        : Math.max(clearX, leadX + CALLOUT_SIDE_ELBOW_OFFSET);
    const textX = elbowX + direction * CALLOUT_TEXT_SIDE_PAD;
    const labelX = textX + direction * CALLOUT_LINE_TEXT_GAP;

    return {
      ...callout,
      leadX,
      leadY,
      elbowX,
      elbowY: callout.textY,
      textX,
      labelX,
      nameX: labelX + direction * nameOffset,
    };
  });
}

function resolveSliceColorIndex(entry, fallbackIndex) {
  return Number.isFinite(entry?.colorIndex) ? entry.colorIndex : fallbackIndex;
}

const PieChartBuilder = ({
  data,
  width,
  height,
  onSliceClick,
  legendValueMode,
  interactive,
  colorPalette,
  showLegend,
  showCenterLabel,
  maxLegendItems,
  promoteHoveredOverflowItem,
  reverseLayout,
  sortMode,
  showCallouts,
  maxCallouts,
  onSliceHover,
  onSliceLeave,
  highlightedKey,
  sliceStrokeWidth,
  showInnerOutline,
  centerFillColor,
  startAngleDeg,
  onLabelLayoutChange,
}) => {
  const total = data.reduce((sum, entry) => sum + entry.value, 0);
  const [hoveredSlice, setHoveredSlice] = useState(null);
  const lastHoveredShapeRef = useRef(null);
  const svgRef = useRef(null);
  // Rendered width of the widest stats line on each side, in viewBox units.
  const [statsWidths, setStatsWidths] = useState({ left: 0, right: 0 });
  // How far the labels reach past the chart's square on either side. The
  // viewBox widens by this much both ways (keeping the ring centred), so a
  // narrow card shrinks the chart and its labels together instead of letting
  // the labels spill out of the card.
  const [labelOverhang, setLabelOverhang] = useState(0);
  const [labelBoxes, setLabelBoxes] = useState({ key: "[]", boxes: [] });
  const viewboxSize = showCallouts ? CALLOUT_VIEWBOX_SIZE : BASE_VIEWBOX_SIZE;
  const chartCenter = viewboxSize / 2;
  const chartRadius = showCallouts ? 108 : 86;
  // Where the first slice starts, in degrees clockwise from 3 o'clock
  // (-90 = 12 o'clock, 180 = 9 o'clock). Slices then run clockwise.
  const angleOffset = ((Number.isFinite(startAngleDeg) ? startAngleDeg : -90) * Math.PI) / 180;

  const resolvedPalette =
    Array.isArray(colorPalette) && colorPalette.length > 0
      ? colorPalette
      : DEFAULT_BOLD_PIE_PALETTE;

  const sortedData = useMemo(
    () => {
      const filtered = [...data].filter((entry) => entry.value > 0);
      if (sortMode === "none") return filtered;
      return filtered.sort((a, b) => b.value - a.value);
    },
    [data, sortMode]
  );
  const ownHoveredSlice =
    hoveredSlice != null && hoveredSlice >= 0 && hoveredSlice < sortedData.length
      ? hoveredSlice
      : null;

  useEffect(() => {
    if (hoveredSlice != null && ownHoveredSlice == null) {
      setHoveredSlice(null);
    }
  }, [hoveredSlice, ownHoveredSlice]);

  // A slice hovered from outside the chart (e.g. a legend row elsewhere on the
  // page) is drawn exactly like one hovered on the chart itself.
  const highlightedSlice = useMemo(() => {
    if (highlightedKey == null || highlightedKey === "") return null;
    const index = sortedData.findIndex((entry) => entry.key === highlightedKey);
    return index >= 0 ? index : null;
  }, [highlightedKey, sortedData]);
  const safeHoveredSlice = ownHoveredSlice ?? highlightedSlice;

  const legendData = useMemo(() => {
    const withIndex = sortedData.map((entry, index) => ({ entry, index }));
    if (!Number.isFinite(maxLegendItems) || maxLegendItems <= 0 || withIndex.length <= maxLegendItems) {
      return withIndex;
    }

    const limit = Math.max(1, Math.floor(maxLegendItems));
    const visible = withIndex.slice(0, limit);

    if (
      promoteHoveredOverflowItem &&
      safeHoveredSlice != null &&
      safeHoveredSlice >= limit &&
      withIndex[safeHoveredSlice]
    ) {
      return [...visible.slice(0, Math.max(0, limit - 1)), withIndex[safeHoveredSlice]];
    }

    return visible;
  }, [maxLegendItems, promoteHoveredOverflowItem, safeHoveredSlice, sortedData]);

  let cumulativeValue = 0;
  let hoveredShape = null;

  const slices = sortedData.map((entry, index) => {
    const startAngle = total > 0 ? (cumulativeValue / total) * 2 * Math.PI + angleOffset : angleOffset;
    cumulativeValue += entry.value;
    const endAngle = total > 0 ? (cumulativeValue / total) * 2 * Math.PI + angleOffset : angleOffset;

    const largeArcFlag = endAngle - startAngle > Math.PI ? 1 : 0;
    const startX = chartCenter + chartRadius * Math.cos(startAngle);
    const startY = chartCenter + chartRadius * Math.sin(startAngle);
    const endX = chartCenter + chartRadius * Math.cos(endAngle);
    const endY = chartCenter + chartRadius * Math.sin(endAngle);
    const fill = resolvedPalette[resolveSliceColorIndex(entry, index) % resolvedPalette.length];
    const isHovered = safeHoveredSlice === index;

    // With an inner outline the slice is a ring segment whose inner edge sits
    // just outside the center disc, so its stroke stays visible around the hole.
    const innerRadius = showInnerOutline && showCenterLabel ? CENTER_RADIUS + sliceStrokeWidth / 2 : 0;
    // A slice spanning the whole pie has identical start/end points, so a
    // single arc command degenerates to nothing; draw it as a full circle
    // (two half arcs), or a full ring when there is an inner hole.
    const isFullCircle = endAngle - startAngle >= 2 * Math.PI - 1e-6;
    const circlePath = (r, sweep) =>
      [
        `M ${chartCenter} ${chartCenter - r}`,
        `A ${r} ${r} 0 1 ${sweep} ${chartCenter} ${chartCenter + r}`,
        `A ${r} ${r} 0 1 ${sweep} ${chartCenter} ${chartCenter - r}`,
        "Z",
      ].join(" ");
    const pathData = isFullCircle
      ? innerRadius
        ? `${circlePath(chartRadius, 1)} ${circlePath(innerRadius, 0)}`
        : circlePath(chartRadius, 1)
      : innerRadius
      ? [
          `M ${chartCenter + innerRadius * Math.cos(startAngle)} ${chartCenter + innerRadius * Math.sin(startAngle)}`,
          `L ${startX} ${startY}`,
          `A ${chartRadius} ${chartRadius} 0 ${largeArcFlag} 1 ${endX} ${endY}`,
          `L ${chartCenter + innerRadius * Math.cos(endAngle)} ${chartCenter + innerRadius * Math.sin(endAngle)}`,
          `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${chartCenter + innerRadius * Math.cos(startAngle)} ${chartCenter + innerRadius * Math.sin(startAngle)}`,
          "Z",
        ].join(" ")
      : [
          `M ${chartCenter} ${chartCenter}`,
          `L ${startX} ${startY}`,
          `A ${chartRadius} ${chartRadius} 0 ${largeArcFlag} 1 ${endX} ${endY}`,
          "Z",
        ].join(" ");

    if (isHovered) hoveredShape = { pathData, fill };

    const handleSelect = (event) => {
      if (!interactive || typeof onSliceClick !== "function") return;
      // A slice click is its own action: don't let it also open the card it sits in.
      event?.stopPropagation?.();
      onSliceClick(entry.solves, entry);
    };

    const handleMouseEnter = () => {
      setHoveredSlice(index);
      onSliceHover?.(entry, index);
    };

    const handleMouseLeave = () => {
      setHoveredSlice(null);
      onSliceLeave?.(entry, index);
    };

    return (
      <path
        key={entry.label}
        d={pathData}
        fill={isHovered ? fill : "transparent"}
        onClick={handleSelect}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={{
          cursor: interactive ? "pointer" : "default",
          transform: isHovered ? "scale(1.04)" : "scale(1)",
          transformOrigin: `${chartCenter}px ${chartCenter}px`,
          transition: "transform 0.2s ease-in-out, stroke-width 0.2s ease-in-out, fill 0.2s ease-in-out",
          stroke: fill,
          strokeWidth: `${sliceStrokeWidth}px`,
        }}
      />
    );
  });

  // SVG paints in DOM order, so later slices would cover a hovered earlier one.
  // A non-interactive copy drawn after all slices lifts the hovered slice on top;
  // it keeps the last shape while fading out so the un-hover still animates.
  if (hoveredShape) lastHoveredShapeRef.current = hoveredShape;
  const overlayShape = hoveredShape || lastHoveredShapeRef.current;
  const hoveredOverlay = overlayShape ? (
    <path
      d={overlayShape.pathData}
      fill={overlayShape.fill}
      style={{
        pointerEvents: "none",
        opacity: hoveredShape ? 1 : 0,
        transform: hoveredShape ? "scale(1.04)" : "scale(1)",
        transformOrigin: `${chartCenter}px ${chartCenter}px`,
        transition: "transform 0.2s ease-in-out, opacity 0.2s ease-in-out",
        stroke: overlayShape.fill,
        strokeWidth: `${sliceStrokeWidth}px`,
      }}
    />
  ) : null;

  const activeSlice = safeHoveredSlice != null ? sortedData[safeHoveredSlice] : sortedData[0] || null;
  const activePercent = activeSlice && total > 0 ? Math.round((activeSlice.value / total) * 100) : 0;
  const showCalloutSet = showCallouts && sortedData.length > 0;
  // Where each slice's label would like to sit, before rows are spread apart.
  const calloutAnchors = useMemo(() => {
    if (!showCalloutSet || total <= 0) return [];
    let cumulative = 0;
    return sortedData.map((entry, index) => {
      const sliceMidValue = cumulative + entry.value / 2;
      cumulative += entry.value;
      const midAngle = (sliceMidValue / total) * 2 * Math.PI + angleOffset;
      const cosAngle = Math.cos(midAngle);
      const sinAngle = Math.sin(midAngle);
      const outerX = chartCenter + (chartRadius + 4) * cosAngle;
      const outerY = chartCenter + (chartRadius + 4) * sinAngle;
      // Pull labels in a bit near the top/bottom so they don't pile against the
      // bounds. The falloff is smooth so a label's row stays in the same order
      // as its slice around the ring (a hard cutoff let neighbours swap rows,
      // crossing leader lines and stranding top labels far from their slice).
      const textSpread = CALLOUT_TEXT_VERTICAL_SPREAD * (1 - 0.48 * sinAngle * sinAngle);
      return {
        entry,
        index,
        direction: cosAngle >= 0 ? 1 : -1,
        midAngle,
        cosAngle,
        sinAngle,
        outerX,
        outerY,
        textY: outerY + sinAngle * textSpread,
      };
    });
  }, [angleOffset, chartCenter, chartRadius, showCalloutSet, sortedData, total]);

  // Pinned labels always show. The rest fill in largest-first, but only where
  // a label has a row of its own on its side of the chart, so labels spread
  // around the ring instead of bunching up; hovering any slice shows its label.
  const promotedCallouts = useMemo(() => {
    if (!calloutAnchors.length) return [];
    const unlimited = !Number.isFinite(maxCallouts) || maxCallouts <= 0;
    const limit = unlimited ? calloutAnchors.length : Math.max(1, Math.floor(maxCallouts));
    const chosen = calloutAnchors.filter((anchor) => anchor.entry?.alwaysShowCallout);
    const hasRoom = (anchor) =>
      chosen.every(
        (other) =>
          other.direction !== anchor.direction ||
          Math.abs(other.textY - anchor.textY) >= CALLOUT_MIN_GAP * CALLOUT_SPACING_FACTOR
      );

    const rest = calloutAnchors
      .filter((anchor) => !anchor.entry?.alwaysShowCallout)
      .sort((a, b) => b.entry.value - a.entry.value || a.index - b.index);
    for (const anchor of rest) {
      if (chosen.length >= limit) break;
      if (hasRoom(anchor)) chosen.push(anchor);
    }

    if (
      promoteHoveredOverflowItem &&
      safeHoveredSlice != null &&
      calloutAnchors[safeHoveredSlice] &&
      !chosen.some((anchor) => anchor.index === safeHoveredSlice)
    ) {
      // Shown only while hovered, so it doesn't count toward the fitted width.
      chosen.push({ ...calloutAnchors[safeHoveredSlice], transient: true });
    }

    return chosen;
  }, [calloutAnchors, maxCallouts, promoteHoveredOverflowItem, safeHoveredSlice]);

  const callouts = useMemo(() => {
    if (!promotedCallouts.length) return [];

    const baseCallouts = promotedCallouts.map((anchor) => {
      const percent = Math.round((anchor.entry.value / total) * 100);
      const lines = normalizeCalloutLines(anchor.entry, percent);
      return {
        ...anchor,
        lines,
        stats: Array.isArray(anchor.entry?.calloutSegments) && anchor.entry.calloutSegments.length
          ? {
              // Pre-coloured runs (e.g. "A 9.00 · B 9.50"); the joined text
              // stands in for the lead when estimating widths.
              lead: anchor.entry.calloutSegments.map((segment) => segment.text).join(""),
              rest: "",
              segments: anchor.entry.calloutSegments,
            }
          : splitCalloutStats(lines),
        isActive: safeHoveredSlice == null ? anchor.index === 0 : safeHoveredSlice === anchor.index,
      };
    });

    const leftCallouts = resolveCalloutSideLayout(
      baseCallouts.filter((callout) => callout.direction < 0),
      -1,
      chartCenter,
      chartRadius,
      statsWidths.left
    );

    const rightCallouts = resolveCalloutSideLayout(
      baseCallouts.filter((callout) => callout.direction > 0),
      1,
      chartCenter,
      chartRadius,
      statsWidths.right
    );

    return [...leftCallouts, ...rightCallouts].sort((a, b) => a.index - b.index);
  }, [chartCenter, chartRadius, promotedCallouts, safeHoveredSlice, statsWidths, total]);

  // Measure the stats text so the name column sits a fixed gap past it,
  // whatever font the page ends up using.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = (side) =>
      Array.from(svg.querySelectorAll(`.pieChartCalloutSecondary[data-side="${side}"]`)).reduce(
        (max, node) => Math.max(max, node.getComputedTextLength?.() || 0),
        0
      );
    const next = { left: Math.ceil(measure("left")), right: Math.ceil(measure("right")) };
    setStatsWidths((prev) =>
      prev.left === next.left && prev.right === next.right ? prev : next
    );

    let minX = 0;
    let maxX = viewboxSize;
    const boxes = [];
    svg.querySelectorAll(".pieChartCallout:not([data-transient])").forEach((node) => {
      const box = node.getBBox?.();
      if (!box || !box.width) return;
      minX = Math.min(minX, box.x);
      maxX = Math.max(maxX, box.x + box.width);
      boxes.push({
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.ceil(box.width),
        height: Math.ceil(box.height),
      });
    });
    const reach = Math.max(0, -minX, maxX - viewboxSize);
    // Rounded so sub-pixel text measurements don't keep nudging the chart.
    const overhang = reach > 0 ? Math.ceil((reach + CALLOUT_VIEWBOX_PAD) / 4) * 4 : 0;
    setLabelOverhang((prev) => (prev === overhang ? prev : overhang));
    const boxesKey = JSON.stringify(boxes);
    setLabelBoxes((prev) => (prev.key === boxesKey ? prev : { key: boxesKey, boxes }));
  }, [callouts, viewboxSize]);

  const viewBoxOverhang = showCallouts ? labelOverhang : 0;
  const viewBoxWidth = viewboxSize + viewBoxOverhang * 2;
  // Tells the parent where the labels sit (in viewBox units) so it can keep
  // its own controls clear of them.
  useEffect(() => {
    onLabelLayoutChange?.({
      viewBox: { x: -viewBoxOverhang, y: 0, width: viewBoxWidth, height: viewboxSize },
      boxes: labelBoxes.boxes,
    });
  }, [labelBoxes, onLabelLayoutChange, viewBoxOverhang, viewBoxWidth, viewboxSize]);

  if (total === 0 || sortedData.length === 0) {
    return <p className="pieChartEmpty">No solves available</p>;
  }

  return (
    <div
      className={`pieChartRoot ${reverseLayout ? "pieChartRoot--reverse" : ""} ${!showLegend ? "pieChartRoot--chartOnly" : ""}`}
      style={{ width, height }}
    >
      <div className="pieChartCanvas">
        <svg
          ref={svgRef}
          className="pieChartSvg"
          viewBox={`${-viewBoxOverhang} 0 ${viewBoxWidth} ${viewboxSize}`}
          preserveAspectRatio="xMidYMid meet"
        >
          {slices}
          {hoveredOverlay}
          {callouts.map((callout) => {
            const fill =
              resolvedPalette[
                resolveSliceColorIndex(callout.entry, callout.index) % resolvedPalette.length
              ];
            const textAnchor = callout.direction > 0 ? "start" : "end";
            return (
              <g
                key={`${callout.entry.label}-callout`}
                className={`pieChartCallout ${callout.isActive ? "is-active" : ""}`}
                data-transient={callout.transient ? "true" : undefined}
                onMouseEnter={() => {
                  setHoveredSlice(callout.index);
                  onSliceHover?.(callout.entry, callout.index);
                }}
                onMouseLeave={() => {
                  setHoveredSlice(null);
                  onSliceLeave?.(callout.entry, callout.index);
                }}
                onFocus={() => {
                  setHoveredSlice(callout.index);
                  onSliceHover?.(callout.entry, callout.index);
                }}
                onBlur={() => {
                  setHoveredSlice(null);
                  onSliceLeave?.(callout.entry, callout.index);
                }}
                onClick={(event) => {
                  if (!interactive || typeof onSliceClick !== "function") return;
                  event.stopPropagation();
                  onSliceClick(callout.entry.solves, callout.entry);
                }}
                style={{
                  cursor: interactive ? "pointer" : "default",
                  "--pie-callout-accent": fill,
                }}
              >
                <path
                  className="pieChartCalloutLine"
                  d={`M ${callout.outerX} ${callout.outerY} L ${callout.leadX} ${callout.leadY} L ${callout.elbowX} ${callout.elbowY} L ${callout.textX} ${callout.textY}`}
                />
                <circle
                  className="pieChartCalloutDot"
                  cx={callout.outerX}
                  cy={callout.outerY}
                  r="2.75"
                />
                {callout.stats.lead ? (
                  <text
                    x={callout.labelX}
                    y={callout.textY}
                    dominantBaseline="central"
                    textAnchor={textAnchor}
                    className="pieChartCalloutSecondary"
                    data-side={callout.direction > 0 ? "right" : "left"}
                  >
                    {callout.stats.segments ? (
                      callout.stats.segments.map((segment, segmentIndex) => (
                        <tspan
                          key={segmentIndex}
                          className={segment.strong ? "pieChartCalloutAverage" : undefined}
                          style={segment.color ? { fill: segment.color } : undefined}
                        >
                          {segment.text}
                        </tspan>
                      ))
                    ) : (
                      <>
                        <tspan className="pieChartCalloutAverage">{callout.stats.lead}</tspan>
                        {callout.stats.rest ? ` · ${callout.stats.rest}` : null}
                      </>
                    )}
                  </text>
                ) : null}
                <text
                  x={callout.stats.lead ? callout.nameX : callout.labelX}
                  y={callout.textY}
                  dominantBaseline="central"
                  textAnchor={textAnchor}
                  className="pieChartCalloutPrimary"
                >
                  {callout.lines[0]}
                </text>
              </g>
            );
          })}
          {showCenterLabel && (
            <>
              <circle
                cx={chartCenter}
                cy={chartCenter}
                r={CENTER_RADIUS}
                fill={centerFillColor || "var(--primary-color, rgba(7, 12, 15, 0.88))"}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1.5"
              />
              <text x={chartCenter} y={chartCenter - 6} textAnchor="middle" className="pieChartCenterValue">
                {activePercent}%
              </text>
              <text x={chartCenter} y={chartCenter + 16} textAnchor="middle" className="pieChartCenterLabel">
                {activeSlice?.label || ""}
              </text>
            </>
          )}
        </svg>
      </div>

      {showLegend && (
        <div
          className={[
            "pieChartLegend",
            !maxLegendItems && sortedData.length > 6 ? "pieChartLegend--grid" : "",
            !maxLegendItems && sortedData.length > 10 ? "pieChartLegend--gridWide" : "",
            !maxLegendItems && sortedData.length > 14 ? "pieChartLegend--gridXL" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
        {legendData.map(({ entry, index }) => {
          const percent = Math.round((entry.value / total) * 100);
          const isActive = safeHoveredSlice === index;
          const legendMeta = legendValueMode === "count" ? `${entry.value}` : `${entry.value} · ${percent}%`;
          const legendColor =
            resolvedPalette[resolveSliceColorIndex(entry, index) % resolvedPalette.length];
          return (
            <button
              key={entry.label}
              type="button"
              className={`pieChartLegendItem ${isActive ? "is-active" : ""}`}
              style={{
                "--pie-legend-accent": legendColor,
                "--pie-legend-bar-width": `${Math.max(percent, 6)}%`,
              }}
              onClick={(event) => {
                if (!interactive || typeof onSliceClick !== "function") return;
                event.stopPropagation();
                onSliceClick(entry.solves, entry);
              }}
              onMouseEnter={() => setHoveredSlice(index)}
              onMouseLeave={() => setHoveredSlice(null)}
              onFocus={() => setHoveredSlice(index)}
              onBlur={() => setHoveredSlice(null)}
            >
              <span className="pieChartLegendBar" aria-hidden="true">
                <span className="pieChartLegendBarFill" />
              </span>
              <span
                className="pieChartLegendSwatch"
                style={{ backgroundColor: legendColor }}
              />
              <span className="pieChartLegendText" title={entry.label}>
                {entry.label}
              </span>
              <span className="pieChartLegendMeta">
                {legendMeta}
              </span>
            </button>
          );
        })}
        </div>
      )}
    </div>
  );
};

PieChartBuilder.propTypes = {
  data: PropTypes.arrayOf(
    PropTypes.shape({
      label: PropTypes.string.isRequired,
      value: PropTypes.number.isRequired,
      colorIndex: PropTypes.number,
      solves: PropTypes.arrayOf(
        PropTypes.shape({
          time: PropTypes.number.isRequired,
          scramble: PropTypes.string.isRequired,
          event: PropTypes.string.isRequired
        })
      ).isRequired
    })
  ).isRequired,
  width: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  height: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  onSliceClick: PropTypes.func,
  legendValueMode: PropTypes.oneOf(["count", "count-percent"]),
  interactive: PropTypes.bool,
  colorPalette: PropTypes.arrayOf(PropTypes.string),
  showLegend: PropTypes.bool,
  showCenterLabel: PropTypes.bool,
  maxLegendItems: PropTypes.number,
  promoteHoveredOverflowItem: PropTypes.bool,
  reverseLayout: PropTypes.bool,
  sortMode: PropTypes.oneOf(["value-desc", "none"]),
  showCallouts: PropTypes.bool,
  maxCallouts: PropTypes.number,
  startAngleDeg: PropTypes.number,
  onLabelLayoutChange: PropTypes.func,
  onSliceHover: PropTypes.func,
  onSliceLeave: PropTypes.func,
  highlightedKey: PropTypes.string,
  sliceStrokeWidth: PropTypes.number,
  showInnerOutline: PropTypes.bool,
  centerFillColor: PropTypes.string,
};

PieChartBuilder.defaultProps = {
  width: "100%",
  height: "100%",
  onSliceClick: null,
  legendValueMode: "count-percent",
  interactive: true,
  colorPalette: undefined,
  showLegend: true,
  showCenterLabel: true,
  maxLegendItems: null,
  promoteHoveredOverflowItem: false,
  reverseLayout: false,
  sortMode: "value-desc",
  showCallouts: false,
  maxCallouts: null,
  startAngleDeg: -90,
  onSliceHover: null,
  onSliceLeave: null,
  highlightedKey: null,
  sliceStrokeWidth: 5,
  showInnerOutline: false,
  centerFillColor: null,
};

export default PieChartBuilder;
