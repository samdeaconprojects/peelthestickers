import React, { useMemo, useState } from "react";
import { formatTime } from "../TimeList/TimeUtils";
import PuzzleSVG from "../PuzzleSVGs/PuzzleSVG";
import { useSettings } from "../../contexts/SettingsContext";

function formatMetric(value, average = false) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return "-";
  return formatTime(numeric, average);
}

export function formatEventLabel(event) {
  const ev = String(event || "").trim().toUpperCase();
  const labelMap = {
    "222": "2x2",
    "333": "3x3",
    "444": "4x4",
    "555": "5x5",
    "666": "6x6",
    "777": "7x7",
    "333OH": "OH",
    "333FEW": "FMC",
    "333BLD": "3BLD",
    "444BLD": "4BLD",
    "555BLD": "5BLD",
    "333MULTIBLD": "MBLD",
    "PYRAMINX": "Pyra",
    "CLOCK": "Clock",
    "SKEWB": "Skewb",
    "SQ1": "Sq-1",
    "MEGAMINX": "Mega",
  };
  return labelMap[ev] || ev || "Event";
}

function getPuzzleIconEvent(event) {
  const ev = String(event || "").trim().toUpperCase();
  if (["333OH", "333BLD", "333MULTIBLD", "333FEW"].includes(ev)) return "333";
  if (ev === "444BLD") return "444";
  if (ev === "555BLD") return "555";
  return ev;
}

function isNxNStyleEvent(event) {
  return ["222", "333", "444", "555", "666", "777", "333OH", "333FEW", "333BLD", "444BLD", "555BLD", "333MULTIBLD"]
    .includes(String(event || "").trim().toUpperCase());
}

function MatrixValueButton({ value = null, average = false, className = "", onClick = null }) {
  const disabled = value == null || typeof onClick !== "function";

  return (
    <button
      type="button"
      className={`statsEventMatrixValueBtn ${disabled ? "is-disabled" : ""} ${className}`}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
    >
      <div className="statsEventMatrixValue">{formatMetric(value, average)}</div>
    </button>
  );
}

function MatrixToggleButtons({
  showWorst = false,
  sortByCount = false,
  onToggleWorst = null,
  onToggleSortByCount = null,
}) {
  return (
    <>
      <button
        type="button"
        aria-pressed={showWorst}
        className={`statsToggleBtn barChartToggleBtn statsEventMatrixWorstToggle ${showWorst ? "is-active" : ""}`}
        onClick={() => onToggleWorst?.()}
      >
        {showWorst ? "Hide worst" : "Show worst"}
      </button>
      <button
        type="button"
        aria-pressed={sortByCount}
        className={`statsToggleBtn barChartToggleBtn statsEventMatrixWorstToggle ${sortByCount ? "is-active" : ""}`}
        onClick={() => onToggleSortByCount?.()}
      >
        Sort by count
      </button>
    </>
  );
}

function MatrixSessionToggle({ mainOnly = false, onToggleMainOnly = null }) {
  return (
    <label className="statsEventMatrixToggle">
      <input
        type="checkbox"
        checked={!mainOnly}
        onChange={(event) => onToggleMainOnly?.(!event.target.checked)}
      />
      <span className="statsEventMatrixToggleLabel">
        {mainOnly ? "Main Sessions" : "All Sessions"}
      </span>
    </label>
  );
}

function MatrixCornerControls({
  mainOnly = false,
  showWorst = false,
  sortByCount = false,
  showSessionToggle = true,
  onToggleMainOnly = null,
  onToggleWorst = null,
  onToggleSortByCount = null,
}) {
  return (
    <div
      className={`statsEventMatrixCorner statsEventMatrixMetricHead statsEventMatrixFirstCol${
        showSessionToggle && !mainOnly ? " is-active" : ""
      }`}
    >
      {showSessionToggle ? (
        <MatrixSessionToggle mainOnly={mainOnly} onToggleMainOnly={onToggleMainOnly} />
      ) : (
        <span className="statsEventMatrixFirstColContent">Event</span>
      )}
      <MatrixToggleButtons
        showWorst={showWorst}
        sortByCount={sortByCount}
        onToggleWorst={onToggleWorst}
        onToggleSortByCount={onToggleSortByCount}
      />
    </div>
  );
}

function MatrixCell({
  item,
  metricKey,
  best = null,
  worst = null,
  average = false,
  onStatSelect = null,
  showWorst = false,
}) {
  return (
    <div className={`statsEventMatrixCell statsEventMatrixCell--${metricKey}`}>
      <div className="statsEventMatrixValueStack">
        <MatrixValueButton
          value={best}
          average={average}
          className="statsEventMatrixValueBtn--best"
          onClick={() =>
            onStatSelect?.({
              event: item?.event,
              metricKey,
              variant: "best",
              value: best,
              mainOnly: item?.mainOnly !== false,
            })
          }
        />
        {showWorst ? (
          <MatrixValueButton
            value={worst}
            average={average}
            className="statsEventMatrixValueBtn--worst"
            onClick={() =>
              onStatSelect?.({
                event: item?.event,
                metricKey,
                variant: "worst",
                value: worst,
                mainOnly: item?.mainOnly !== false,
              })
            }
          />
        ) : null}
      </div>
    </div>
  );
}

export default function AllEventsTimeMatrix({
  items: sourceItems = [],
  loading = false,
  mainOnly = false,
  onToggleMainOnly = null,
  onStatSelect = null,
  // Click an event's header to open that event on its own.
  onEventSelect = null,
  orientation = "horizontal",
  showSessionToggle = true,
}) {
  const { settings } = useSettings();
  const puzzleSvgStyle = settings?.matrixPuzzleSvgStyle || "color";
  const [showWorst, setShowWorst] = useState(false);
  const [sortByCount, setSortByCount] = useState(false);
  const items = useMemo(() => {
    if (!sortByCount) return sourceItems;
    return [...sourceItems].sort(
      (a, b) => Number(b?.solveCount || 0) - Number(a?.solveCount || 0)
    );
  }, [sourceItems, sortByCount]);
  const isVertical = orientation === "vertical";
  // Horizontal (Overall card) rows are kept short; many events switch to the
  // dense type scale so every column fits a laptop-width card without scrolling.
  const matrixRowHeight = isVertical ? (showWorst ? 62 : 52) : showWorst ? 50 : 38;
  const isDense = !isVertical && items.length > 9;
  const eventHeadProps = (item) =>
    typeof onEventSelect === "function"
      ? {
          role: "button",
          tabIndex: 0,
          title: `Open ${formatEventLabel(item.event)} session view`,
          style: { cursor: "pointer" },
          onClick: () => onEventSelect(item.event),
          onKeyDown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onEventSelect(item.event);
            }
          },
        }
      : {};
  const gridStyle = isVertical
    ? {
        gridTemplateColumns: "minmax(96px, 1.05fr) repeat(3, minmax(0, 1fr))",
        gridTemplateRows: `auto repeat(${Math.max(1, items.length)}, ${matrixRowHeight}px)`,
      }
    : {
        gridTemplateColumns: `96px repeat(${Math.max(1, items.length)}, minmax(${isDense ? 44 : 72}px, 1fr))`,
        gridTemplateRows: `auto repeat(3, ${matrixRowHeight}px)`,
      };

  return (
    <div
      className={`statsEventMatrix ${isVertical ? "statsEventMatrix--vertical" : "statsEventMatrix--compact"} ${
        isDense ? "statsEventMatrix--dense" : ""
      } ${showWorst ? "statsEventMatrix--showWorst" : ""} ${loading ? "is-loading" : ""}`}
      aria-busy={loading}
    >
      {isVertical && (
        <div className="statsEventMatrixToolbar">
          {showSessionToggle && (
            <MatrixSessionToggle mainOnly={mainOnly} onToggleMainOnly={onToggleMainOnly} />
          )}
          <MatrixToggleButtons
            showWorst={showWorst}
            sortByCount={sortByCount}
            onToggleWorst={() => setShowWorst((current) => !current)}
            onToggleSortByCount={() => setSortByCount((current) => !current)}
          />
        </div>
      )}
      <div className="statsEventMatrixScroller">
        <div className="statsEventMatrixGrid" style={gridStyle}>
          {isVertical ? (
            <>
              {["Event", "Single", "AO5", "AO12"].map((label) => (
                <div key={label} className="statsEventMatrixMetricHead statsEventMatrixMetricHead--centered">
                  <span>{label}</span>
                </div>
              ))}

              {items.map((item) => (
                <React.Fragment key={`row-${item.event}`}>
                  <div
                    className="statsEventMatrixEventHead statsEventMatrixFirstCol statsEventMatrixEventHead--vertical"
                    {...eventHeadProps(item)}
                  >
                    <div className="statsEventMatrixEventTitle">
                      <span
                        className={`statsEventMatrixEventIcon ${
                          isNxNStyleEvent(item.event) ? "is-nxn" : "is-other"
                        }`}
                        data-event={getPuzzleIconEvent(item.event)}
                        aria-hidden="true"
                      >
                        <PuzzleSVG
                          event={getPuzzleIconEvent(item.event)}
                          scramble={item.scramble || ""}
                          isStatsHeaderIcon
                          colorStyle={puzzleSvgStyle}
                        />
                      </span>
                      <span className="statsEventMatrixEventLabel">{formatEventLabel(item.event)}</span>
                    </div>
                    <small>{Number(item.solveCount || 0).toLocaleString()}</small>
                  </div>
                  <MatrixCell
                    item={item}
                    metricKey="single"
                    best={item.singleBest}
                    worst={item.singleWorst}
                    average={false}
                    onStatSelect={onStatSelect}
                    showWorst={showWorst}
                  />
                  <MatrixCell
                    item={item}
                    metricKey="ao5"
                    best={item.ao5Best}
                    worst={item.ao5Worst}
                    average
                    onStatSelect={onStatSelect}
                    showWorst={showWorst}
                  />
                  <MatrixCell
                    item={item}
                    metricKey="ao12"
                    best={item.ao12Best}
                    worst={item.ao12Worst}
                    average
                    onStatSelect={onStatSelect}
                    showWorst={showWorst}
                  />
                </React.Fragment>
              ))}
            </>
          ) : (
            <>
              <MatrixCornerControls
                mainOnly={mainOnly}
                showWorst={showWorst}
                sortByCount={sortByCount}
                showSessionToggle={showSessionToggle}
                onToggleMainOnly={onToggleMainOnly}
                onToggleWorst={() => setShowWorst((current) => !current)}
                onToggleSortByCount={() => setSortByCount((current) => !current)}
              />
              {items.map((item) => (
                <div
                  key={`head-${item.event}`}
                  className="statsEventMatrixEventHead"
                  {...eventHeadProps(item)}
                >
                  <div className="statsEventMatrixEventTitle">
                    <span
                      className={`statsEventMatrixEventIcon ${
                        isNxNStyleEvent(item.event) ? "is-nxn" : "is-other"
                      }`}
                      data-event={getPuzzleIconEvent(item.event)}
                      aria-hidden="true"
                    >
                      <PuzzleSVG
                        event={getPuzzleIconEvent(item.event)}
                        scramble={item.scramble || ""}
                        isStatsHeaderIcon
                        colorStyle={puzzleSvgStyle}
                      />
                      </span>
                    <span className="statsEventMatrixEventLabel">{formatEventLabel(item.event)}</span>
                  </div>
                  <small>{Number(item.solveCount || 0).toLocaleString()}</small>
                </div>
              ))}

              <div className="statsEventMatrixMetricHead statsEventMatrixFirstCol">
                <span className="statsEventMatrixFirstColContent">Single</span>
              </div>
              {items.map((item) => (
                <MatrixCell
                  key={`single-${item.event}`}
                  item={item}
                  metricKey="single"
                  best={item.singleBest}
                  worst={item.singleWorst}
                  average={false}
                  onStatSelect={onStatSelect}
                  showWorst={showWorst}
                />
              ))}

              <div className="statsEventMatrixMetricHead statsEventMatrixFirstCol">
                <span className="statsEventMatrixFirstColContent">AO5</span>
              </div>
              {items.map((item) => (
                <MatrixCell
                  key={`ao5-${item.event}`}
                  item={item}
                  metricKey="ao5"
                  best={item.ao5Best}
                  worst={item.ao5Worst}
                  average
                  onStatSelect={onStatSelect}
                  showWorst={showWorst}
                />
              ))}

              <div className="statsEventMatrixMetricHead statsEventMatrixFirstCol">
                <span className="statsEventMatrixFirstColContent">AO12</span>
              </div>
              {items.map((item) => (
                <MatrixCell
                  key={`ao12-${item.event}`}
                  item={item}
                  metricKey="ao12"
                  best={item.ao12Best}
                  worst={item.ao12Worst}
                  average
                  onStatSelect={onStatSelect}
                  showWorst={showWorst}
                />
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
