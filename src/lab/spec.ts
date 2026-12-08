import { z } from "zod";

// A strategy is data, never code: the agent or the person writes rules, and
// the app's own engine (engine.ts) turns them into trades. That is what makes
// a reported result checkable: nothing but the engine can produce one.

const period = (fallback: number) =>
  z.number().int().min(1).max(500).default(fallback);
const field = z.enum(["open", "high", "low", "close"]);
const barsAgo = z.number().int().min(0).max(50).optional();

export const seriesSchema = z.discriminatedUnion("indicator", [
  z.object({
    indicator: z.literal("price"),
    field: field.default("close"),
    bars_ago: barsAgo,
  }),
  z.object({
    indicator: z.enum(["sma", "ema"]),
    period: period(20),
    field: field.default("close"),
    bars_ago: barsAgo,
  }),
  z.object({
    indicator: z.enum([
      "rsi",
      "atr",
      "atr_pct",
      "adx",
      "plus_di",
      "minus_di",
    ]),
    period: period(14),
    bars_ago: barsAgo,
  }),
  z.object({
    indicator: z.enum(["macd", "macd_signal", "macd_hist"]),
    fast: period(12),
    slow: period(26),
    signal: period(9),
    bars_ago: barsAgo,
  }),
  z.object({
    indicator: z.enum(["bb_upper", "bb_middle", "bb_lower", "bb_width"]),
    period: period(20),
    deviations: z.number().min(0.1).max(10).default(2),
    bars_ago: barsAgo,
  }),
  z.object({
    indicator: z.enum(["stoch_k", "stoch_d"]),
    period: period(14),
    smooth: period(3),
    signal: period(3),
    bars_ago: barsAgo,
  }),
  z.object({
    indicator: z.enum(["highest", "lowest"]),
    period: period(20),
    field: field.optional(),
    bars_ago: barsAgo,
  }),
]);

export const operandSchema = z.union([z.number().finite(), seriesSchema]);

export const conditionSchema = z.object({
  left: operandSchema,
  op: z.enum(["above", "below", "crosses_above", "crosses_below"]),
  right: operandSchema,
});

export const strategySchema = z
  .object({
    long: z.array(conditionSchema).min(1).max(8).optional(),
    short: z.array(conditionSchema).min(1).max(8).optional(),
    stop: z.discriminatedUnion("type", [
      z.object({
        type: z.literal("atr"),
        period: z.number().int().min(1).max(200).default(14),
        multiple: z.number().min(0.1).max(20),
      }),
      z.object({
        type: z.literal("percent"),
        percent: z.number().min(0.05).max(50),
      }),
    ]),
    reward_risk: z.number().min(0.1).max(20),
  })
  .refine((s) => s.long || s.short, {
    message: "Give long or short entry conditions, or both.",
  });

export const settingsSchema = z.object({
  years: z.number().min(0.25).max(20).default(2),
  held_back_pct: z.number().min(0).max(50).default(25),
  fee_pct: z.number().min(0).max(2).default(0.1),
  slippage_pct: z.number().min(0).max(2).default(0.05),
  risk_pct: z.number().min(0.1).max(10).default(1),
  max_leverage: z.number().min(1).max(10).default(1),
});

export const passBarSchema = z.object({
  min_trades: z.number().int().min(1).max(10000).default(100),
  max_drawdown_pct: z.number().min(1).max(100).default(20),
  min_profit_factor: z.number().min(0.5).max(10).default(1.1),
});

// The longest test each interval allows, so one run never needs more than
// about 45,000 candles (nine requests to the market data provider).
export const maxYears = {
  "15min": 1,
  "1h": 5,
  "1day": 20,
  "1week": 20,
} as const;

export type Series = z.infer<typeof seriesSchema>;
export type Operand = z.infer<typeof operandSchema>;
export type Condition = z.infer<typeof conditionSchema>;
export type Strategy = z.infer<typeof strategySchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type PassBar = z.infer<typeof passBarSchema>;

export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export type Trade = {
  side: "long" | "short";
  entry_time: number;
  entry_price: number;
  exit_time: number;
  exit_price: number;
  exit: "stop" | "target" | "end";
  pnl: number;
  r: number;
};

export type Metrics = {
  start: number;
  end: number;
  bars: number;
  trades: number;
  wins: number;
  win_rate: number | null;
  profit_factor: number | null;
  gross_profit: number;
  gross_loss: number;
  net_return_pct: number;
  max_drawdown_pct: number;
  avg_r: number | null;
  buy_hold_pct: number;
};

export type Check = {
  key: "trades" | "drawdown" | "profit_factor" | "held_back";
  label: string;
  ok: boolean;
};

export type Verdict = "pass" | "fail" | "held_back_fail";
