/** The local calendar date of an epoch-ms instant, as YYYY-MM-DD. A practice
    day is a local date with at least one visit on it. */
export function practiceDayOf(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}
