import type {
  Bar,
  Check,
  Condition,
  Metrics,
  Operand,
  PassBar,
  Series,
  Settings,
  Strategy,
  Trade,
  Verdict,
} from "./spec";

// The backtest engine. Pure functions over closed candles, no I/O, so the same
// rules give the same trades every time.
//
// Fill model, chosen to lean pessimistic rather than flatter a strategy:
// - Rules are read at a candle's close; the order fills at the next open.
// - Slippage moves every fill against the trade; fees are charged on the
//   notional of both fills.
// - When one candle reaches both the stop and the target, the stop counts.
// - A candle that opens beyond the stop (a gap) fills at that open.

export const START_EQUITY = 10_000;
type Values = Float64Array;

const blank = (n: number) => new Float64Array(n).fill(NaN);

function firstDefined(a: Values) {
  for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i])) return i;
  return a.length;
}

function sma(src: Values, p: number) {
  const n = src.length,
    out = blank(n),
    f = firstDefined(src);
  let sum = 0;
  for (let i = f; i < n; i++) {
    sum += src[i];
    if (i - f >= p) sum -= src[i - p];
    if (i - f >= p - 1) out[i] = sum / p;
  }
  return out;
}

// Exponential average seeded with the simple average of its first window;
// alpha 2/(p+1) is the usual EMA, 1/p is Wilder's smoothing (RSI, ATR, ADX).
function smooth(src: Values, p: number, alpha: number) {
  const n = src.length,
    out = blank(n),
    f = firstDefined(src);
  if (f + p > n) return out;
  let v = 0;
  for (let i = f; i < f + p; i++) v += src[i];
  v /= p;
  out[f + p - 1] = v;
  for (let i = f + p; i < n; i++) {
    v = alpha * src[i] + (1 - alpha) * v;
    out[i] = v;
  }
  return out;
}
const ema = (src: Values, p: number) => smooth(src, p, 2 / (p + 1));
const rma = (src: Values, p: number) => smooth(src, p, 1 / p);

function stdev(src: Values, mean: Values, p: number) {
  const n = src.length,
    out = blank(n);
  let sq = 0;
  for (let i = 0; i < n; i++) {
    sq += src[i] * src[i];
    if (i >= p) sq -= src[i - p] * src[i - p];
    if (i >= p - 1) out[i] = Math.sqrt(Math.max(0, sq / p - mean[i] ** 2));
  }
  return out;
}

// Highest (or lowest) value over the previous p candles, not counting the
// current one, so "close crosses above highest 20" is a breakout.
function extreme(src: Values, p: number, highest: boolean) {
  const n = src.length,
    out = blank(n),
    window: number[] = [];
  const better = (a: number, b: number) => (highest ? a >= b : a <= b);
  for (let i = 0; i < n; i++) {
    while (window.length && window[0] < i - p) window.shift();
    if (i >= p) out[i] = src[window[0]];
    while (window.length && better(src[i], src[window.at(-1)!])) window.pop();
    window.push(i);
  }
  return out;
}

class Context {
  readonly n: number;
  private cache = new Map<string, Values>();
  constructor(readonly bars: Bar[]) {
    this.n = bars.length;
  }
  private memo(key: string, make: () => Values) {
    let v = this.cache.get(key);
    if (!v) this.cache.set(key, (v = make()));
    return v;
  }
  field(f: "open" | "high" | "low" | "close") {
    return this.memo(f, () => Float64Array.from(this.bars, (b) => b[f]));
  }
  tr() {
    return this.memo("tr", () => {
      const { bars } = this,
        out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        const b = bars[i],
          c = i ? bars[i - 1].close : b.close;
        out[i] = i
          ? Math.max(b.high - b.low, Math.abs(b.high - c), Math.abs(b.low - c))
          : b.high - b.low;
      }
      return out;
    });
  }
  atr(p: number) {
    return this.memo("atr" + p, () => rma(this.tr(), p));
  }
  private dmi(p: number) {
    const plus = this.memo("+di" + p, () => {
      const { bars } = this,
        up = blank(this.n),
        down = blank(this.n),
        tr = blank(this.n);
      for (let i = 1; i < this.n; i++) {
        const u = bars[i].high - bars[i - 1].high,
          d = bars[i - 1].low - bars[i].low;
        up[i] = u > d && u > 0 ? u : 0;
        down[i] = d > u && d > 0 ? d : 0;
        tr[i] = this.tr()[i];
      }
      const str = rma(tr, p),
        sUp = rma(up, p),
        sDown = rma(down, p);
      const pdi = blank(this.n),
        mdi = blank(this.n),
        dx = blank(this.n);
      for (let i = 0; i < this.n; i++) {
        if (Number.isNaN(str[i])) continue;
        pdi[i] = str[i] ? (100 * sUp[i]) / str[i] : 0;
        mdi[i] = str[i] ? (100 * sDown[i]) / str[i] : 0;
        const sum = pdi[i] + mdi[i];
        dx[i] = sum ? (100 * Math.abs(pdi[i] - mdi[i])) / sum : 0;
      }
      this.cache.set("-di" + p, mdi);
      this.cache.set("adx" + p, rma(dx, p));
      return pdi;
    });
    return {
      plus,
      minus: this.cache.get("-di" + p)!,
      adx: this.cache.get("adx" + p)!,
    };
  }
  series(s: Series): Values {
    const key = JSON.stringify({ ...s, bars_ago: 0 });
    const base = this.memo(key, () => this.compute(s));
    const k = s.bars_ago ?? 0;
    if (!k) return base;
    return this.memo(key + "@" + k, () => {
      const out = blank(this.n);
      for (let i = k; i < this.n; i++) out[i] = base[i - k];
      return out;
    });
  }
  private compute(s: Series): Values {
    const close = this.field("close");
    switch (s.indicator) {
      case "price":
        return this.field(s.field);
      case "sma":
        return sma(this.field(s.field), s.period);
      case "ema":
        return ema(this.field(s.field), s.period);
      case "rsi": {
        const gain = blank(this.n),
          loss = blank(this.n);
        for (let i = 1; i < this.n; i++) {
          const d = close[i] - close[i - 1];
          gain[i] = Math.max(d, 0);
          loss[i] = Math.max(-d, 0);
        }
        const g = rma(gain, s.period),
          l = rma(loss, s.period),
          out = blank(this.n);
        for (let i = 0; i < this.n; i++)
          if (!Number.isNaN(g[i]))
            out[i] = l[i] === 0 ? (g[i] === 0 ? 50 : 100) : 100 - 100 / (1 + g[i] / l[i]);
        return out;
      }
      case "atr":
        return this.atr(s.period);
      case "atr_pct": {
        const a = this.atr(s.period);
        return Float64Array.from(a, (v, i) => (100 * v) / close[i]);
      }
      case "adx":
        return this.dmi(s.period).adx;
      case "plus_di":
        return this.dmi(s.period).plus;
      case "minus_di":
        return this.dmi(s.period).minus;
      case "macd":
      case "macd_signal":
      case "macd_hist": {
        const fast = ema(close, s.fast),
          slow = ema(close, s.slow);
        const macd = Float64Array.from(fast, (v, i) => v - slow[i]);
        if (s.indicator === "macd") return macd;
        const signal = ema(macd, s.signal);
        if (s.indicator === "macd_signal") return signal;
        return Float64Array.from(macd, (v, i) => v - signal[i]);
      }
      case "bb_upper":
      case "bb_middle":
      case "bb_lower":
      case "bb_width": {
        const mid = sma(close, s.period);
        if (s.indicator === "bb_middle") return mid;
        const sd = stdev(close, mid, s.period),
          d = s.deviations;
        if (s.indicator === "bb_upper")
          return Float64Array.from(mid, (m, i) => m + d * sd[i]);
        if (s.indicator === "bb_lower")
          return Float64Array.from(mid, (m, i) => m - d * sd[i]);
        return Float64Array.from(mid, (m, i) => (200 * d * sd[i]) / m);
      }
      case "stoch_k":
      case "stoch_d": {
        const hh = extreme(this.field("high"), s.period - 1, true),
          ll = extreme(this.field("low"), s.period - 1, false),
          raw = blank(this.n),
          { bars } = this;
        for (let i = s.period - 1; i < this.n; i++) {
          const hi = Math.max(s.period > 1 ? hh[i] : -Infinity, bars[i].high),
            lo = Math.min(s.period > 1 ? ll[i] : Infinity, bars[i].low);
          raw[i] = hi === lo ? 50 : (100 * (close[i] - lo)) / (hi - lo);
        }
        const k = sma(raw, s.smooth);
        return s.indicator === "stoch_k" ? k : sma(k, s.signal);
      }
      case "highest":
        return extreme(this.field(s.field ?? "high"), s.period, true);
      case "lowest":
        return extreme(this.field(s.field ?? "low"), s.period, false);
    }
  }
}

// One indicator's values over `bars`, aligned with them; NaN until defined.
export function indicator(bars: Bar[], s: Series): Float64Array {
  return new Context(bars).series(s);
}

// Candles an indicator needs before its value settles: three times its window
// for the smoothed ones, so the first trades see the same values later ones do.
function lookback(s: Series): number {
  const extra = s.bars_ago ?? 0;
  switch (s.indicator) {
    case "price":
      return 1 + extra;
    case "sma":
    case "highest":
    case "lowest":
    case "bb_upper":
    case "bb_middle":
    case "bb_lower":
    case "bb_width":
      return s.period + 1 + extra;
    case "stoch_k":
    case "stoch_d":
      return s.period + s.smooth + s.signal + extra;
    case "macd":
    case "macd_signal":
    case "macd_hist":
      return 3 * (Math.max(s.fast, s.slow) + s.signal) + extra;
    case "adx":
      return 6 * s.period + extra;
    default:
      return 3 * s.period + 1 + extra;
  }
}

export function warmupBars(spec: Strategy) {
  const conditions = [...(spec.long ?? []), ...(spec.short ?? [])];
  let bars = spec.stop.type === "atr" ? 3 * spec.stop.period + 1 : 1;
  for (const c of conditions)
    for (const o of [c.left, c.right])
      if (typeof o !== "number") bars = Math.max(bars, lookback(o));
  return bars + 1;
}

function compile(ctx: Context, c: Condition) {
  const values = (o: Operand) =>
    typeof o === "number" ? null : ctx.series(o);
  const lv = values(c.left),
    rv = values(c.right);
  const at = (v: Values | null, o: Operand, i: number) =>
    v ? v[i] : (o as number);
  return (i: number) => {
    const l = at(lv, c.left, i),
      r = at(rv, c.right, i);
    if (c.op === "above") return l > r;
    if (c.op === "below") return l < r;
    if (i < 1) return false;
    const pl = at(lv, c.left, i - 1),
      pr = at(rv, c.right, i - 1);
    return c.op === "crosses_above" ? l > r && pl <= pr : l < r && pl >= pr;
  };
}

type Position = {
  side: 1 | -1;
  qty: number;
  entry: number;
  stop: number;
  target: number;
  time: number;
  risk: number;
  fee: number;
};

export type Run = {
  trades: Trade[];
  equity: Float64Array;
  first: number;
};

// Simulate the strategy over `bars`. Signals are read only on candles from
// `from` on, and only once every indicator has warmed up.
export function simulate(
  bars: Bar[],
  spec: Strategy,
  settings: Settings,
  from: number,
): Run {
  const n = bars.length,
    ctx = new Context(bars);
  const long = spec.long?.map((c) => compile(ctx, c));
  const short = spec.short?.map((c) => compile(ctx, c));
  const atr = spec.stop.type === "atr" ? ctx.atr(spec.stop.period) : null;
  let first = bars.findIndex((b) => b.time >= from);
  first = first < 0 ? n : Math.max(first, warmupBars(spec));
  const fee = settings.fee_pct / 100,
    slip = settings.slippage_pct / 100;
  const equity = new Float64Array(n);
  const trades: Trade[] = [];
  let cash = START_EQUITY,
    pos: Position | null = null,
    pending: { side: 1 | -1; atr: number } | null = null;

  const close = (b: Bar, raw: number, exit: Trade["exit"]) => {
    const p = pos!,
      fill = raw * (1 - p.side * slip),
      exitFee = p.qty * fill * fee,
      gross = p.side * (fill - p.entry) * p.qty;
    cash += gross - exitFee;
    const pnl = gross - exitFee - p.fee;
    trades.push({
      side: p.side === 1 ? "long" : "short",
      entry_time: p.time,
      entry_price: p.entry,
      exit_time: b.time,
      exit_price: fill,
      exit,
      pnl,
      r: pnl / p.risk,
    });
    pos = null;
  };

  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (pending) {
      const { side } = pending,
        entry = b.open * (1 + side * slip),
        dist =
          spec.stop.type === "atr"
            ? pending.atr * spec.stop.multiple
            : (entry * spec.stop.percent) / 100;
      pending = null;
      if (dist > 0 && Number.isFinite(dist)) {
        const qty = Math.min(
          (cash * settings.risk_pct) / 100 / dist,
          (cash * settings.max_leverage) / entry,
        );
        const entryFee = qty * entry * fee;
        cash -= entryFee;
        pos = {
          side,
          qty,
          entry,
          stop: entry - side * dist,
          target: entry + side * dist * spec.reward_risk,
          time: b.time,
          risk: qty * dist,
          fee: entryFee,
        };
      }
    }
    if (pos) {
      const p: Position = pos,
        s = p.side;
      const stopHit = (x: number) => s * (x - p.stop) <= 0,
        targetHit = (x: number) => s * (x - p.target) >= 0;
      const adverse = s === 1 ? b.low : b.high,
        favorable = s === 1 ? b.high : b.low;
      if (stopHit(b.open)) close(b, b.open, "stop");
      else if (stopHit(adverse)) close(b, p.stop, "stop");
      else if (targetHit(b.open)) close(b, b.open, "target");
      else if (targetHit(favorable)) close(b, p.target, "target");
    }
    if (pos && i === n - 1) close(b, b.close, "end");
    const open = pos as Position | null;
    equity[i] = cash + (open ? open.side * (b.close - open.entry) * open.qty : 0);
    if (open || i < first || i >= n - 1 || cash <= 0) continue;
    const goLong = !!long && long.every((f) => f(i)),
      goShort = !!short && short.every((f) => f(i));
    if (goLong === goShort) continue;
    const a = atr ? atr[i] : 0;
    if (Number.isNaN(a)) continue;
    pending = { side: goLong ? 1 : -1, atr: a };
  }
  return { trades, equity, first };
}

// Metrics for candles [start, end] of a run. A trade counts in the period it
// opened in; return and drawdown follow the equity marked at each close.
export function measure(
  bars: Bar[],
  run: Run,
  start: number,
  end: number,
): Metrics {
  const { equity } = run,
    from = bars[start].time,
    to = bars[end].time;
  const trades = run.trades.filter(
    (t) => t.entry_time >= from && t.entry_time <= to,
  );
  const base = start > 0 ? equity[start - 1] : START_EQUITY;
  let peak = base,
    drawdown = 0;
  for (let i = start; i <= end; i++) {
    peak = Math.max(peak, equity[i]);
    drawdown = Math.max(drawdown, (peak - equity[i]) / peak);
  }
  const wins = trades.filter((t) => t.pnl > 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = -trades
    .filter((t) => t.pnl <= 0)
    .reduce((s, t) => s + t.pnl, 0);
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    start: from,
    end: to,
    bars: end - start + 1,
    trades: trades.length,
    wins: wins.length,
    win_rate: trades.length ? round((100 * wins.length) / trades.length, 1) : null,
    profit_factor: grossLoss > 0 ? round(grossProfit / grossLoss, 3) : null,
    gross_profit: round(grossProfit),
    gross_loss: round(grossLoss),
    net_return_pct: round(100 * (equity[end] / base - 1)),
    max_drawdown_pct: round(100 * drawdown),
    avg_r: trades.length
      ? round(trades.reduce((s, t) => s + t.r, 0) / trades.length, 3)
      : null,
    buy_hold_pct: round(100 * (bars[end].close / bars[start].open - 1)),
  };
}

function profitable(m: Metrics, min: number) {
  return m.gross_loss === 0 ? m.gross_profit > 0 : m.profit_factor! >= min;
}

// The bar applies to the development period. A strategy that clears it must
// also hold up on the held-back months, which it was never tuned on.
export function judge(
  dev: Metrics,
  held: Metrics | null,
  bar: PassBar,
): { verdict: Verdict; checks: Check[] } {
  const checks: Check[] = [
    {
      key: "trades",
      label: `At least ${bar.min_trades} trades`,
      ok: dev.trades >= bar.min_trades,
    },
    {
      key: "drawdown",
      label: `Drawdown at most ${bar.max_drawdown_pct}%`,
      ok: dev.max_drawdown_pct <= bar.max_drawdown_pct,
    },
    {
      key: "profit_factor",
      label: `Profit factor at least ${bar.min_profit_factor}`,
      ok: dev.trades > 0 && profitable(dev, bar.min_profit_factor),
    },
  ];
  const devOk = checks.every((c) => c.ok);
  if (held)
    checks.push({
      key: "held_back",
      label: `Held-back months: profit factor at least ${bar.min_profit_factor}, drawdown at most ${bar.max_drawdown_pct}%`,
      ok:
        held.trades > 0 &&
        profitable(held, bar.min_profit_factor) &&
        held.max_drawdown_pct <= bar.max_drawdown_pct,
    });
  const verdict: Verdict = !devOk
    ? "fail"
    : checks.every((c) => c.ok)
      ? "pass"
      : "held_back_fail";
  return { verdict, checks };
}

// At most `points` evenly spaced [time, equity] pairs from the first tested
// candle on, for a curve that stays small at any test length.
export function curve(bars: Bar[], run: Run, points = 600) {
  const out: [number, number][] = [],
    span = bars.length - run.first;
  if (span <= 0) return out;
  const step = Math.max(1, Math.ceil(span / points));
  for (let i = run.first; i < bars.length; i += step)
    out.push([bars[i].time, Math.round(run.equity[i] * 100) / 100]);
  const last = bars.length - 1;
  if (out.at(-1)?.[0] !== bars[last].time)
    out.push([bars[last].time, Math.round(run.equity[last] * 100) / 100]);
  return out;
}

const MAX_TRADES = 15000;

// One backtest over loaded candles: simulate, split off the held-back months,
// measure both periods and judge them against the bar.
export function backtest(
  bars: Bar[],
  strategy: Strategy,
  settings: Settings,
  bar: PassBar,
  start: number,
):
  | { error: string }
  | {
      verdict: Verdict;
      checks: Check[];
      development: Metrics;
      held_back: Metrics | null;
      equity: [number, number][];
      trades: Trade[];
    } {
  const sim = simulate(bars, strategy, settings, start);
  const last = bars.length - 1;
  if (sim.first >= last - 1)
    return {
      error:
        "Not enough candles for these rules. Use a longer period or shorter indicator windows.",
    };
  if (sim.trades.length > MAX_TRADES)
    return {
      error: `The rules traded ${sim.trades.length} times, close to every candle. Add a filter so entries are selective.`,
    };
  const from = bars[sim.first].time,
    to = bars[last].time;
  const splitTime = to - ((to - from) * settings.held_back_pct) / 100;
  let split = settings.held_back_pct
    ? bars.findIndex((b) => b.time > splitTime)
    : -1;
  if (split <= sim.first + 1 || split > last) split = -1;
  const development = measure(bars, sim, sim.first, split < 0 ? last : split - 1);
  const held_back = split < 0 ? null : measure(bars, sim, split, last);
  const { verdict, checks } = judge(development, held_back, bar);
  return {
    verdict,
    checks,
    development,
    held_back,
    equity: curve(bars, sim),
    trades: sim.trades,
  };
}
