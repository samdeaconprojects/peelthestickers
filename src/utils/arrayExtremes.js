// Math.min(...values) passes every value as an argument, which overflows the
// call stack somewhere past 100,000 of them. These have no such limit.
export function minOf(values) {
  let out = Infinity;
  for (const value of values) out = Math.min(out, value);
  return out;
}

export function maxOf(values) {
  let out = -Infinity;
  for (const value of values) out = Math.max(out, value);
  return out;
}
