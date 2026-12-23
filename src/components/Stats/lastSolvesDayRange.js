// Past this many solves the Range picker asks how to show them: day buckets
// (one small summary per day) or every solve.
export const LARGE_SOLVE_FRAME = 1000;

// First day whose buckets, counted back from the newest, cover the last n
// solves. Whole days only, so the range holds n solves or slightly more; all of
// them when there are fewer than n. "" when there are no solves.
export function findLastSolvesStartDay(items, n) {
  const days = (Array.isArray(items) ? items : [])
    .map((item) => ({
      day: String(item?.BucketDay || "").trim(),
      count: Number(item?.SolveCountTotal) || 0,
    }))
    .filter((item) => item.day && item.count > 0)
    .sort((a, b) => b.day.localeCompare(a.day));

  let total = 0;
  for (const { day, count } of days) {
    total += count;
    if (total >= n) return day;
  }
  return days.length ? days[days.length - 1].day : "";
}
