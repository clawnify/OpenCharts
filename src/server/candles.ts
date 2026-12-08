import type { Bar } from "../lab/spec";

type Row = {
  datetime: string;
  open: number;
  high: number;
  low: number;
  close: number;
};

// Twelve Data rows as candles, oldest first, timed in UTC as requested; null
// when a time does not parse. The provider can list one time twice: NVDA's
// weekly history starts with its IPO week twice, once with every price ten
// times too high. Identical rows collapse into one. Rows that disagree are both
// dropped, since nothing says which is right and a missing candle distorts a
// test less than a wrong one.
export function toBars(rows: Row[]): Bar[] | null {
  const byTime = new Map<number, Bar | null>();
  for (const { datetime, open, high, low, close } of rows) {
    const time =
      Date.parse(
        datetime.length === 10
          ? datetime + "T00:00:00Z"
          : datetime.replace(" ", "T") + "Z",
      ) / 1000;
    if (!Number.isFinite(time)) return null;
    if (!byTime.has(time)) {
      byTime.set(time, { time, open, high, low, close });
      continue;
    }
    const seen = byTime.get(time);
    if (
      seen &&
      (seen.open !== open ||
        seen.high !== high ||
        seen.low !== low ||
        seen.close !== close)
    )
      byTime.set(time, null);
  }
  return [...byTime.values()]
    .filter((b): b is Bar => b !== null)
    .sort((a, b) => a.time - b.time);
}
