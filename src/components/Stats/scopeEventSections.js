import { getRelayEventName, isRelayEventId } from "../../defaultEvents";

// Same names, rows and order as the event selector (EventSelector.js).
const ROWS = [
  {
    key: "nxn",
    className: "event-gallery--six",
    events: [
      ["222", "2x2"],
      ["333", "3x3"],
      ["444", "4x4"],
      ["555", "5x5"],
      ["666", "6x6"],
      ["777", "7x7"],
    ],
  },
  {
    key: "variants",
    className: "event-gallery--six",
    events: [
      ["333OH", "OH"],
      ["333FEW", "Fewest"],
      ["FMC", "Fewest"],
      ["333BLD", "3BLD"],
      ["444BLD", "4BLD"],
      ["555BLD", "5BLD"],
      ["333MULTIBLD", "MBLD"],
      ["MBLD", "MBLD"],
    ],
  },
  {
    key: "other",
    className: "event-gallery--six event-gallery--compact",
    events: [
      ["PYRAMINX", "Pyraminx"],
      ["SKEWB", "Skewb"],
      ["SQ1", "Square-1"],
      ["MEGAMINX", "Megaminx"],
      ["CLOCK", "Clock"],
      ["FTO", "FTO"],
    ],
  },
];

const BUILT_IN_IDS = new Set(ROWS.flatMap((row) => row.events.map(([id]) => id)));

// Groups the events a user has into the event selector's sections, leaving out
// empty rows. customEvents supplies the names of user-made events and relays.
export function buildScopeEventSections(eventIds, customEvents = []) {
  const ids = [...new Set((eventIds || []).map((id) => String(id || "").toUpperCase()).filter(Boolean))];
  const present = new Set(ids);
  const customById = new Map(
    (customEvents || []).map((event) => [String(event?.EventID || event?.id || "").toUpperCase(), event])
  );

  const mainRows = ROWS.map((row) => ({
    ...row,
    events: row.events.filter(([id]) => present.has(id)).map(([id, name]) => ({ id, name })),
  })).filter((row) => row.events.length);

  const relays = [];
  const custom = [];
  for (const id of ids) {
    if (BUILT_IN_IDS.has(id)) continue;
    const record = customById.get(id);
    const name = getRelayEventName(id) || record?.EventName || record?.name || id.replace(/_/g, " ");
    (isRelayEventId(id) || record?.isRelayEvent ? relays : custom).push({ id, name });
  }

  return [
    { key: "main", label: "Main", rows: mainRows },
    { key: "relays", label: "Relays", rows: [{ key: "relays", className: "event-gallery--relay", events: relays }] },
    { key: "custom", label: "Custom events", rows: [{ key: "custom", className: "event-gallery--auto", events: custom }] },
  ].filter((section) => section.rows.some((row) => row.events.length));
}
