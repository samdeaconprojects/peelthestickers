import React from "react";
import PieChart from "./PieChart";
import { formatEventLabel } from "./AllEventsTimeMatrix";

function EventCountPieChart({ sessions, sessionStats, profileColor }) {
  const hasStats = sessionStats && typeof sessionStats === "object";
  const hasSessions = sessions && typeof sessions === "object";

  if (!hasStats && !hasSessions) {
    return <PieChart data={[]} title="Event Breakdown" profileColor={profileColor} />;
  }

  const eventCounts = {};

  if (hasStats) {
    Object.entries(sessionStats).forEach(([event, sessionMap]) => {
      if (!sessionMap || typeof sessionMap !== "object") return;

      Object.values(sessionMap).forEach((stats) => {
        const count =
          stats && typeof stats.SolveCountTotal === "number"
            ? stats.SolveCountTotal
            : 0;

        if (count > 0) {
          eventCounts[event] = (eventCounts[event] || 0) + count;
        }
      });
    });
  }

  if (Object.keys(eventCounts).length === 0 && hasSessions) {
    Object.entries(sessions).forEach(([event, solveList]) => {
      const count = Array.isArray(solveList) ? solveList.length : 0;
      if (count > 0) eventCounts[event] = count;
    });
  }

  const data = Object.entries(eventCounts).map(([event, count]) => ({
    // event codes ("333") -> names ("3x3"), same as the Stats event cards
    label: formatEventLabel(event),
    value: count,
    solves: [],
  }));

  return <PieChart data={data} title="Event Breakdown" profileColor={profileColor} />;
}

export default EventCountPieChart;
