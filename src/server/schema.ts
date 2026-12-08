import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  sql,
  text,
} from "@clawnify/db";

export const drawings = sqliteTable(
  "drawings",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    symbol: text("symbol").notNull(),
    interval: text("interval").notNull(),
    kind: text("kind", { enum: ["level", "trend"] }).notNull(),
    time1: integer("time1").notNull(),
    price1: real("price1").notNull(),
    time2: integer("time2"),
    price2: real("price2"),
  },
  (table) => [
    index("drawings_chart").on(table.owner, table.symbol, table.interval),
    check("drawing_kind", sql`${table.kind} IN ('level','trend')`),
  ],
);

// Closed candles cached per market, one row per bucket of up to 5000.
export const candleBuckets = sqliteTable(
  "candle_buckets",
  {
    symbol: text("symbol").notNull(),
    interval: text("interval").notNull(),
    bucket: integer("bucket").notNull(),
    bars: text("bars").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.symbol, table.interval, table.bucket] }),
  ],
);

// The unbroken run of candles the cache holds for one market.
export const candleSeries = sqliteTable(
  "candle_series",
  {
    symbol: text("symbol").notNull(),
    interval: text("interval").notNull(),
    firstTime: integer("first_time").notNull(),
    lastTime: integer("last_time").notNull(),
    completeFrom: integer("complete_from"),
    checkedAt: integer("checked_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.symbol, table.interval] })],
);

// Every backtest run is kept, passed or not, so the count of attempts behind
// a passing strategy stays visible.
export const backtests = sqliteTable(
  "backtests",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    symbol: text("symbol").notNull(),
    interval: text("interval").notNull(),
    name: text("name").notNull(),
    strategy: text("strategy").notNull(),
    settings: text("settings").notNull(),
    bar: text("bar").notNull(),
    verdict: text("verdict", {
      enum: ["pass", "fail", "held_back_fail"],
    }).notNull(),
    checks: text("checks").notNull(),
    development: text("development").notNull(),
    heldBack: text("held_back"),
    equity: text("equity").notNull(),
    trades: text("trades").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("backtests_chart").on(
      table.owner,
      table.symbol,
      table.interval,
      table.createdAt,
    ),
    index("backtests_recent").on(table.owner, table.createdAt),
    check(
      "backtest_verdict",
      sql`${table.verdict} IN ('pass','fail','held_back_fail')`,
    ),
  ],
);

// A passing strategy frozen at started_at and scored only on later candles.
export const forwardTests = sqliteTable(
  "forward_tests",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    backtestId: text("backtest_id")
      .notNull()
      .references(() => backtests.id),
    symbol: text("symbol").notNull(),
    interval: text("interval").notNull(),
    name: text("name").notNull(),
    strategy: text("strategy").notNull(),
    settings: text("settings").notNull(),
    bar: text("bar").notNull(),
    startedAt: integer("started_at").notNull(),
    latest: text("latest"),
    checkedAt: integer("checked_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("forward_tests_owner").on(table.owner, table.createdAt)],
);
