import { test } from "node:test";
import assert from "node:assert/strict";
import {
  backtest,
  indicator,
  judge,
  simulate,
  START_EQUITY,
} from "../src/lab/engine";
import {
  passBarSchema,
  settingsSchema,
  strategySchema,
  type Bar,
  type Metrics,
} from "../src/lab/spec";

const H = 3600;
const bar = (i: number, o: number, h: number, l: number, c: number): Bar => ({
  time: (i + 1) * H,
  open: o,
  high: h,
  low: l,
  close: c,
});
const flat = (i: number, price: number) => bar(i, price, price + 0.2, price - 0.2, price);
const closes = (values: number[]) =>
  values.map((v, i) => bar(i, v, v + 1, v - 1, v));
const near = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

const noCosts = settingsSchema.parse({
  fee_pct: 0,
  slippage_pct: 0,
  risk_pct: 1,
  max_leverage: 10,
});
// Long when the close crosses above 100: stop 1% below the fill, target 2R.
const crossLong = strategySchema.parse({
  long: [{ left: { indicator: "price" }, op: "crosses_above", right: 100 }],
  stop: { type: "percent", percent: 1 },
  reward_risk: 2,
});
// Two quiet bars, then the close crosses 100 on bar 3: the entry fills at
// the open of bar 4, which each test writes.
const lead = [flat(0, 99), flat(1, 99), flat(2, 99), bar(3, 99, 101, 98.9, 100.5)];

test("sma, ema and rsi on known series", () => {
  const bars = closes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const sma = indicator(bars, { indicator: "sma", period: 3, field: "close" });
  assert.ok(Number.isNaN(sma[1]));
  near(sma[2], 2);
  near(sma[9], 9);
  const steady = closes(Array(20).fill(50));
  const ema = indicator(steady, { indicator: "ema", period: 5, field: "close" });
  near(ema[19], 50);
  const up = closes(Array.from({ length: 30 }, (_, i) => 10 + i));
  near(indicator(up, { indicator: "rsi", period: 14 })[29], 100);
  const down = closes(Array.from({ length: 30 }, (_, i) => 50 - i));
  near(indicator(down, { indicator: "rsi", period: 14 })[29], 0);
});

test("atr of a steady 2-point range is 2", () => {
  const bars = Array.from({ length: 40 }, (_, i) => bar(i, 100, 101, 99, 100));
  near(indicator(bars, { indicator: "atr", period: 14 })[39], 2);
});

test("highest looks back over previous candles, not the current one", () => {
  const bars = [5, 1, 2, 3, 4, 0].map((h, i) => bar(i, 0, h, -1, 0));
  const hi = indicator(bars, { indicator: "highest", period: 3 });
  assert.ok(Number.isNaN(hi[2]));
  near(hi[3], 5);
  near(hi[5], 4);
  const shifted = indicator(bars, { indicator: "price", field: "high", bars_ago: 2 });
  near(shifted[5], 3);
});

test("fills at the next open and takes the target", () => {
  const bars = [...lead, bar(4, 101, 103.5, 100.5, 103), flat(5, 103)];
  const { trades } = simulate(bars, crossLong, noCosts, 0);
  assert.equal(trades.length, 1);
  const t = trades[0];
  assert.equal(t.entry_time, bars[4].time);
  near(t.entry_price, 101);
  assert.equal(t.exit, "target");
  near(t.exit_price, 101 + 2 * 1.01);
  near(t.r, 2);
  near(t.pnl, START_EQUITY * 0.01 * 2);
});

test("a candle that reaches both stop and target counts the stop", () => {
  const bars = [...lead, bar(4, 101, 104, 99, 102), flat(5, 102)];
  const [t] = simulate(bars, crossLong, noCosts, 0).trades;
  assert.equal(t.exit, "stop");
  near(t.exit_price, 101 - 1.01);
  near(t.r, -1);
});

test("a gap through the stop fills at the open", () => {
  const bars = [
    ...lead,
    bar(4, 101, 101.5, 100.2, 100.5),
    bar(5, 98, 98.5, 97, 98),
  ];
  const [t] = simulate(bars, crossLong, noCosts, 0).trades;
  assert.equal(t.exit, "stop");
  near(t.exit_price, 98);
  near(t.r, (98 - 101) / 1.01);
});

test("fees and slippage move every fill against the trade", () => {
  const costs = settingsSchema.parse({
    fee_pct: 0.1,
    slippage_pct: 0.1,
    risk_pct: 1,
    max_leverage: 10,
  });
  const bars = [...lead, bar(4, 101, 103.5, 100.5, 103), flat(5, 103)];
  const [t] = simulate(bars, crossLong, costs, 0).trades;
  const entry = 101 * 1.001,
    dist = entry * 0.01,
    qty = (START_EQUITY * 0.01) / dist,
    exit = (entry + 2 * dist) * 0.999;
  near(t.entry_price, entry);
  near(t.exit_price, exit);
  near(t.pnl, qty * (exit - entry) - qty * (entry + exit) * 0.001, 1e-6);
  assert.ok(t.r < 2);
});

test("shorts mirror longs", () => {
  const spec = strategySchema.parse({
    short: [{ left: { indicator: "price" }, op: "crosses_below", right: 100 }],
    stop: { type: "percent", percent: 1 },
    reward_risk: 1,
  });
  const bars = [
    flat(0, 101),
    flat(1, 101),
    flat(2, 101),
    bar(3, 101, 101.1, 99, 99.5),
    bar(4, 99, 99.2, 97.5, 98),
    flat(5, 98),
  ];
  const [t] = simulate(bars, spec, noCosts, 0).trades;
  assert.equal(t.side, "short");
  assert.equal(t.exit, "target");
  near(t.exit_price, 99 - 0.99);
  near(t.r, 1);
});

test("no signal is read before `from`, and an open trade closes at the end", () => {
  const bars = [...lead, bar(4, 101, 101.5, 100.5, 101), flat(5, 101)];
  assert.equal(simulate(bars, crossLong, noCosts, bars[4].time).trades.length, 0);
  const [t] = simulate(bars, crossLong, noCosts, 0).trades;
  assert.equal(t.exit, "end");
  near(t.exit_price, 101);
});

const metrics = (m: Partial<Metrics>): Metrics => ({
  start: 0,
  end: 1,
  bars: 1,
  trades: 120,
  wins: 60,
  win_rate: 50,
  profit_factor: 1.3,
  gross_profit: 1300,
  gross_loss: 1000,
  net_return_pct: 3,
  max_drawdown_pct: 10,
  avg_r: 0.1,
  buy_hold_pct: 0,
  ...m,
});
const defaultBar = passBarSchema.parse({});

test("the bar judges development; held-back months must also hold up", () => {
  assert.equal(judge(metrics({}), metrics({ trades: 30 }), defaultBar).verdict, "pass");
  assert.equal(judge(metrics({ trades: 99 }), null, defaultBar).verdict, "fail");
  assert.equal(
    judge(metrics({ max_drawdown_pct: 21 }), null, defaultBar).verdict,
    "fail",
  );
  const held = judge(
    metrics({}),
    metrics({ profit_factor: 0.8, gross_profit: 800, gross_loss: 1000 }),
    defaultBar,
  );
  assert.equal(held.verdict, "held_back_fail");
  assert.deepEqual(
    held.checks.filter((c) => !c.ok).map((c) => c.key),
    ["held_back"],
  );
  assert.equal(
    judge(metrics({}), metrics({ trades: 0, gross_profit: 0, gross_loss: 0 }), defaultBar)
      .verdict,
    "held_back_fail",
  );
});

test("backtest splits off the held-back months by time", () => {
  // A slow sine wave: the close crosses its 10-candle average again and again.
  const bars = Array.from({ length: 2000 }, (_, i) => {
    const c = 100 + 10 * Math.sin(i / 15);
    return bar(i, c, c + 0.5, c - 0.5, c);
  });
  const spec = strategySchema.parse({
    long: [
      {
        left: { indicator: "price" },
        op: "crosses_above",
        right: { indicator: "sma", period: 10 },
      },
    ],
    stop: { type: "atr", period: 14, multiple: 2 },
    reward_risk: 2,
  });
  const settings = settingsSchema.parse({ held_back_pct: 25 });
  const r = backtest(bars, spec, settings, passBarSchema.parse({ min_trades: 5 }), 0);
  assert.ok(!("error" in r));
  assert.ok(r.held_back);
  assert.ok(r.development.end < r.held_back.start);
  const share = r.held_back.bars / (r.held_back.bars + r.development.bars);
  near(share, 0.25, 0.01);
  assert.equal(r.development.trades + r.held_back.trades, r.trades.length);
  assert.ok(r.equity.length <= 601);
});
