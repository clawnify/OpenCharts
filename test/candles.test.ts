import { test } from "node:test";
import assert from "node:assert/strict";
import { toBars } from "../src/server/candles";

const row = (datetime: string, open: number, high: number, low: number, close: number) => ({
  datetime,
  open,
  high,
  low,
  close,
});
const day = (date: string) => Date.parse(date + "T00:00:00Z") / 1000;

test("a week listed twice with different prices is dropped", () => {
  // NVDA weekly as Twelve Data returned it on 2026-12-08, newest first: the
  // IPO week appears twice, the second time at ten times the price.
  const bars = toBars([
    row("1999-02-01", 0.039583001, 0.041666999, 0.036068, 0.041276),
    row("1999-01-25", 0.044271, 0.046744999, 0.039583001, 0.039583001),
    row("1999-01-18", 0.043749999, 0.048827998, 0.038802002, 0.041016001),
    row("1999-01-18", 0.4375, 0.48828101, 0.38802099, 0.41015601),
  ]);
  assert.deepEqual(
    bars?.map((b) => b.time),
    [day("1999-01-25"), day("1999-02-01")],
  );
});

test("a candle listed twice with the same prices is kept once", () => {
  const bars = toBars([
    row("2026-12-08 15:00:00", 10, 11, 9, 10.5),
    row("2026-12-08 14:00:00", 9, 10, 8, 10),
    row("2026-12-08 14:00:00", 9, 10, 8, 10),
  ]);
  assert.deepEqual(bars, [
    { time: day("2026-12-08") + 14 * 3600, open: 9, high: 10, low: 8, close: 10 },
    { time: day("2026-12-08") + 15 * 3600, open: 10, high: 11, low: 9, close: 10.5 },
  ]);
});

test("a time that does not parse fails the whole response", () => {
  assert.equal(toBars([row("2026-12-08", 1, 1, 1, 1), row("soon", 1, 1, 1, 1)]), null);
});
