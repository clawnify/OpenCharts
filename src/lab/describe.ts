import type { Condition, Operand, Strategy } from "./spec";

// Rules in words, for people reading a backtest.
const names: Record<string, string> = {
  sma: "SMA",
  ema: "EMA",
  rsi: "RSI",
  atr: "ATR",
  atr_pct: "ATR %",
  adx: "ADX",
  plus_di: "+DI",
  minus_di: "−DI",
  macd: "MACD",
  macd_signal: "MACD signal",
  macd_hist: "MACD histogram",
  bb_upper: "Upper Bollinger band",
  bb_middle: "Middle Bollinger band",
  bb_lower: "Lower Bollinger band",
  bb_width: "Bollinger width %",
  stoch_k: "Stochastic %K",
  stoch_d: "Stochastic %D",
  highest: "Highest",
  lowest: "Lowest",
};
const fieldName = (f: string) => f[0].toUpperCase() + f.slice(1);

export function operandText(o: Operand): string {
  if (typeof o === "number") return o.toLocaleString("en-US");
  let text: string;
  switch (o.indicator) {
    case "price":
      text = fieldName(o.field);
      break;
    case "sma":
    case "ema":
      text = `${names[o.indicator]} ${o.period}${o.field === "close" ? "" : " of " + o.field}`;
      break;
    case "macd":
    case "macd_signal":
    case "macd_hist":
      text = `${names[o.indicator]} ${o.fast}/${o.slow}/${o.signal}`;
      break;
    case "bb_upper":
    case "bb_middle":
    case "bb_lower":
    case "bb_width":
      text = `${names[o.indicator]} ${o.period}, ${o.deviations}σ`;
      break;
    case "stoch_k":
    case "stoch_d":
      text = `${names[o.indicator]} ${o.period}/${o.smooth}/${o.signal}`;
      break;
    case "highest":
    case "lowest":
      text = `${names[o.indicator]} ${o.field ?? (o.indicator === "highest" ? "high" : "low")} of ${o.period} candles`;
      break;
    default:
      text = `${names[o.indicator]} ${o.period}`;
  }
  const ago = o.bars_ago ?? 0;
  return ago ? `${text}, ${ago} candle${ago > 1 ? "s" : ""} ago` : text;
}

export const conditionText = (c: Condition) =>
  `${operandText(c.left)} ${c.op.replace("_", " ")} ${operandText(c.right)}`;

export const stopText = (s: Strategy) =>
  s.stop.type === "atr"
    ? `${s.stop.multiple} × ATR ${s.stop.period} from the entry`
    : `${s.stop.percent}% from the entry`;

// Starting points for a person testing by hand. Generic shapes, no promise
// that any of them works: the backtest is what says so.
export const presets: { id: string; label: string; strategy: Strategy }[] = [
  {
    id: "trend",
    label: "Trend with two confirmations",
    strategy: {
      long: [
        { left: { indicator: "price", field: "close" }, op: "above", right: { indicator: "ema", period: 200, field: "close" } },
        { left: { indicator: "rsi", period: 14 }, op: "crosses_above", right: 50 },
        { left: { indicator: "macd_hist", fast: 12, slow: 26, signal: 9 }, op: "above", right: 0 },
        { left: { indicator: "adx", period: 14 }, op: "above", right: 20 },
      ],
      short: [
        { left: { indicator: "price", field: "close" }, op: "below", right: { indicator: "ema", period: 200, field: "close" } },
        { left: { indicator: "rsi", period: 14 }, op: "crosses_below", right: 50 },
        { left: { indicator: "macd_hist", fast: 12, slow: 26, signal: 9 }, op: "below", right: 0 },
        { left: { indicator: "adx", period: 14 }, op: "above", right: 20 },
      ],
      stop: { type: "atr", period: 14, multiple: 2 },
      reward_risk: 2,
    },
  },
  {
    id: "breakout",
    label: "Breakout of the 50-candle range",
    strategy: {
      long: [
        { left: { indicator: "price", field: "close" }, op: "crosses_above", right: { indicator: "highest", period: 50 } },
        { left: { indicator: "adx", period: 14 }, op: "above", right: 20 },
      ],
      short: [
        { left: { indicator: "price", field: "close" }, op: "crosses_below", right: { indicator: "lowest", period: 50 } },
        { left: { indicator: "adx", period: 14 }, op: "above", right: 20 },
      ],
      stop: { type: "atr", period: 14, multiple: 3 },
      reward_risk: 3,
    },
  },
  {
    id: "reversion",
    label: "Pullback in a trend",
    strategy: {
      long: [
        { left: { indicator: "price", field: "close" }, op: "above", right: { indicator: "ema", period: 200, field: "close" } },
        { left: { indicator: "price", field: "close" }, op: "below", right: { indicator: "bb_lower", period: 20, deviations: 2 } },
        { left: { indicator: "rsi", period: 14 }, op: "below", right: 35 },
      ],
      short: [
        { left: { indicator: "price", field: "close" }, op: "below", right: { indicator: "ema", period: 200, field: "close" } },
        { left: { indicator: "price", field: "close" }, op: "above", right: { indicator: "bb_upper", period: 20, deviations: 2 } },
        { left: { indicator: "rsi", period: 14 }, op: "above", right: 65 },
      ],
      stop: { type: "atr", period: 14, multiple: 1.5 },
      reward_risk: 1.5,
    },
  },
];
