import {
  createRoute,
  PageQuery,
  pageParams,
  pagedResponse,
  type OpenAPIHono,
} from "@clawnify/app";
import { get, query, run } from "@clawnify/db";
import { z } from "zod";
import { chartKey } from "../shared";
import {
  maxYears,
  passBarSchema,
  settingsSchema,
  strategySchema,
  type Bar,
  type Metrics,
  type Settings,
  type Strategy,
  type Trade,
} from "../lab/spec";
import { backtest, measure, simulate, warmupBars } from "../lab/engine";
import {
  cached,
  history,
  MarketError,
  seconds,
  type Interval,
  type MarketEnv,
} from "./market";

export type LabEnv = {
  Bindings: MarketEnv;
  Variables: { owner: string };
};

const YEAR = 365.25 * 86400;

const errorBody = z.object({ error: z.string() });
const json = <T extends z.ZodTypeAny>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const metrics = z.object({
  start: z.number(),
  end: z.number(),
  bars: z.number(),
  trades: z.number(),
  wins: z.number(),
  win_rate: z.number().nullable(),
  profit_factor: z
    .number()
    .nullable()
    .describe("Gross profit over gross loss; null when nothing lost"),
  gross_profit: z.number(),
  gross_loss: z.number(),
  net_return_pct: z.number(),
  max_drawdown_pct: z.number(),
  avg_r: z.number().nullable().describe("Average result in units of risk"),
  buy_hold_pct: z.number(),
});
const check = z.object({
  key: z.enum(["trades", "drawdown", "profit_factor", "held_back"]),
  label: z.string(),
  ok: z.boolean(),
});
const attempts = z
  .object({ total: z.number(), passed: z.number() })
  .describe("Every backtest of this chart, and how many passed");
const summary = z.object({
  id: z.string(),
  name: z.string(),
  symbol: z.string(),
  interval: z.string(),
  verdict: z.enum(["pass", "fail", "held_back_fail"]),
  checks: z.array(check),
  development: metrics,
  held_back: metrics.nullable(),
  created_at: z.number(),
});
const detail = summary.extend({
  strategy: z.any(),
  settings: settingsSchema,
  bar: passBarSchema,
  equity: z.array(z.tuple([z.number(), z.number()])),
  forward_test_id: z.string().nullable(),
});
const trade = z.object({
  side: z.enum(["long", "short"]),
  entry_time: z.number(),
  entry_price: z.number(),
  exit_time: z.number(),
  exit_price: z.number(),
  exit: z.enum(["stop", "target", "end"]),
  pnl: z.number(),
  r: z.number(),
});
const forward = z.object({
  id: z.string(),
  backtest_id: z.string(),
  name: z.string(),
  symbol: z.string(),
  interval: z.string(),
  started_at: z.number(),
  checked_at: z.number().nullable(),
  latest: metrics.nullable().describe("Results on candles since started_at"),
  created_at: z.number(),
});

// Trades are stored as compact arrays: one run can hold thousands.
type Packed = [1 | -1, number, number, number, number, 0 | 1 | 2, number, number];
const exits = ["stop", "target", "end"] as const;
const sig = (v: number) => Number(v.toPrecision(10));
const pack = (t: Trade): Packed => [
  t.side === "long" ? 1 : -1,
  t.entry_time,
  sig(t.entry_price),
  t.exit_time,
  sig(t.exit_price),
  exits.indexOf(t.exit) as 0 | 1 | 2,
  Math.round(t.pnl * 100) / 100,
  Math.round(t.r * 1000) / 1000,
];
const unpack = (p: Packed): Trade => ({
  side: p[0] === 1 ? "long" : "short",
  entry_time: p[1],
  entry_price: p[2],
  exit_time: p[3],
  exit_price: p[4],
  exit: exits[p[5]],
  pnl: p[6],
  r: p[7],
});

type Row = {
  id: string;
  name: string;
  symbol: string;
  interval: string;
  verdict: "pass" | "fail" | "held_back_fail";
  checks: string;
  development: string;
  held_back: string | null;
  created_at: number;
};
const SUMMARY =
  "id,name,symbol,interval,verdict,checks,development,held_back,created_at";
const toSummary = (r: Row) => ({
  id: r.id,
  name: r.name,
  symbol: r.symbol,
  interval: r.interval,
  verdict: r.verdict,
  checks: JSON.parse(r.checks),
  development: JSON.parse(r.development) as Metrics,
  held_back: r.held_back ? (JSON.parse(r.held_back) as Metrics) : null,
  created_at: r.created_at,
});

async function countAttempts(owner: string, symbol: string, interval: string) {
  const row = await get<{ total: number; passed: number }>(
    "SELECT count(*) AS total, coalesce(sum(verdict='pass'),0) AS passed FROM backtests WHERE owner=? AND symbol=? AND interval=?",
    [owner, symbol, interval],
  );
  return { total: row?.total ?? 0, passed: row?.passed ?? 0 };
}

// Candles to load before the test starts so indicators have settled. Markets
// that close at night and at weekends need more calendar time per candle.
function warmupSeconds(spec: Strategy, interval: Interval) {
  const factor = interval === "1day" || interval === "1week" ? 2 : 5;
  return warmupBars(spec) * seconds[interval] * factor;
}

function failure(e: unknown) {
  if (e instanceof MarketError) return { status: e.status, error: e.message };
  throw e;
}

export function labRoutes(app: OpenAPIHono<LabEnv>) {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/backtests",
      summary: "Backtest a strategy on a chart and keep the result",
      description:
        "Runs the rules on closed candles with fees and slippage, judges the development period against the pass bar, then checks the held-back final months. Every run is kept. Loads missing history from Twelve Data; repeat runs on the same chart reuse it.",
      request: {
        body: {
          required: true,
          ...json(
            chartKey.extend({
              name: z.string().trim().min(1).max(80),
              strategy: strategySchema,
              settings: settingsSchema.default({}),
              bar: passBarSchema.default({}),
            }),
            "The chart, the rules, the test settings and the pass bar",
          ),
        },
      },
      responses: {
        201: json(summary.extend({ attempts }), "The kept backtest"),
        400: json(errorBody, "Settings out of range"),
        422: json(errorBody, "Not enough market data"),
        429: json(errorBody, "Rate limited or history still loading"),
        502: json(errorBody, "Market data unavailable"),
      },
    }),
    async (c) => {
      const body = c.req.valid("json");
      const { symbol, name, strategy, settings, bar } = body;
      const interval = body.interval as Interval;
      if (settings.years > maxYears[interval])
        return c.json(
          {
            error: `Test at most ${maxYears[interval]} year${maxYears[interval] > 1 ? "s" : ""} of ${interval} candles.`,
          },
          400,
        );
      const now = Date.now() / 1000,
        start = Math.floor(now - settings.years * YEAR);
      let bars: Bar[];
      try {
        bars = await history(
          c.env,
          symbol,
          interval,
          start - warmupSeconds(strategy, interval),
        );
      } catch (e) {
        const f = failure(e);
        return c.json({ error: f.error }, f.status);
      }
      const result = backtest(bars, strategy, settings, bar, start);
      if ("error" in result) return c.json({ error: result.error }, 422);
      const id = crypto.randomUUID(),
        created = Math.floor(now),
        owner = c.get("owner");
      await run(
        "INSERT INTO backtests(id,owner,symbol,interval,name,strategy,settings,bar,verdict,checks,development,held_back,equity,trades,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          id,
          owner,
          symbol,
          interval,
          name,
          JSON.stringify(strategy),
          JSON.stringify(settings),
          JSON.stringify(bar),
          result.verdict,
          JSON.stringify(result.checks),
          JSON.stringify(result.development),
          result.held_back && JSON.stringify(result.held_back),
          JSON.stringify(result.equity),
          JSON.stringify(result.trades.map(pack)),
          created,
        ],
      );
      return c.json(
        {
          id,
          name,
          symbol,
          interval,
          verdict: result.verdict,
          checks: result.checks,
          development: result.development,
          held_back: result.held_back,
          created_at: created,
          attempts: await countAttempts(owner, symbol, interval),
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backtests",
      summary: "List your backtests, newest first",
      description:
        "Filter by chart (symbol and interval) and by verdict. attempts counts every backtest of the chart filter, whatever the verdict filter.",
      request: {
        query: PageQuery.extend({
          symbol: chartKey.shape.symbol.optional(),
          interval: chartKey.shape.interval.optional(),
          verdict: z.enum(["pass", "fail", "held_back_fail"]).optional(),
        }),
      },
      responses: {
        200: json(
          pagedResponse("items", summary).content["application/json"].schema.extend({
            attempts,
          }),
          "A page of backtests",
        ),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      const { page, limit, offset, search } = pageParams(q);
      const chart: string[] = ["owner=?"],
        args: unknown[] = [c.get("owner")];
      if (q.symbol) {
        chart.push("symbol=?");
        args.push(q.symbol);
      }
      if (q.interval) {
        chart.push("interval=?");
        args.push(q.interval);
      }
      const where = [...chart, "name LIKE ?"],
        filtered = [...args, "%" + search + "%"];
      if (q.verdict) {
        where.push("verdict=?");
        filtered.push(q.verdict);
      }
      const [count, rows, totals] = await Promise.all([
        get<{ total: number }>(
          "SELECT count(*) AS total FROM backtests WHERE " + where.join(" AND "),
          filtered,
        ),
        query<Row>(
          `SELECT ${SUMMARY} FROM backtests WHERE ${where.join(" AND ")} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
          [...filtered, limit, offset],
        ),
        get<{ total: number; passed: number }>(
          "SELECT count(*) AS total, coalesce(sum(verdict='pass'),0) AS passed FROM backtests WHERE " +
            chart.join(" AND "),
          args,
        ),
      ]);
      return c.json(
        {
          items: rows.map(toSummary),
          total: count?.total ?? 0,
          page,
          limit,
          attempts: { total: totals?.total ?? 0, passed: totals?.passed ?? 0 },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backtests/{id}",
      summary: "Read one backtest: rules, settings, results and equity curve",
      request: { params: z.object({ id: z.string().uuid() }) },
      responses: {
        200: json(detail, "The backtest"),
        404: json(errorBody, "Not found"),
      },
    }),
    async (c) => {
      const row = await get<
        Row & { strategy: string; settings: string; bar: string; equity: string }
      >(
        `SELECT ${SUMMARY},strategy,settings,bar,equity FROM backtests WHERE id=? AND owner=?`,
        [c.req.param("id"), c.get("owner")],
      );
      if (!row) return c.json({ error: "Backtest not found." }, 404);
      const fwd = await get<{ id: string }>(
        "SELECT id FROM forward_tests WHERE backtest_id=? AND owner=?",
        [row.id, c.get("owner")],
      );
      return c.json(
        {
          ...toSummary(row),
          strategy: JSON.parse(row.strategy),
          settings: JSON.parse(row.settings),
          bar: JSON.parse(row.bar),
          equity: JSON.parse(row.equity),
          forward_test_id: fwd?.id ?? null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backtests/{id}/trades",
      summary: "List a backtest's trades in time order",
      request: {
        params: z.object({ id: z.string().uuid() }),
        query: PageQuery,
      },
      responses: {
        200: pagedResponse("items", trade),
        404: json(errorBody, "Not found"),
      },
    }),
    async (c) => {
      const { page, limit, offset } = pageParams(c.req.valid("query"));
      const row = await get<{ trades: string }>(
        "SELECT trades FROM backtests WHERE id=? AND owner=?",
        [c.req.param("id"), c.get("owner")],
      );
      if (!row) return c.json({ error: "Backtest not found." }, 404);
      const all = JSON.parse(row.trades) as Packed[];
      return c.json(
        {
          items: all.slice(offset, offset + limit).map(unpack),
          total: all.length,
          page,
          limit,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/forward-tests",
      summary: "Freeze a passing backtest and score it on candles from now on",
      request: {
        body: {
          required: true,
          ...json(
            z.object({ backtest_id: z.string().uuid() }),
            "The backtest to freeze",
          ),
        },
      },
      responses: {
        201: json(forward, "The forward test"),
        404: json(errorBody, "Backtest not found"),
        409: json(errorBody, "Not passed, or already forward testing"),
      },
    }),
    async (c) => {
      const owner = c.get("owner"),
        { backtest_id } = c.req.valid("json");
      const b = await get<{
        name: string;
        symbol: string;
        interval: string;
        verdict: string;
        strategy: string;
        settings: string;
        bar: string;
      }>(
        "SELECT name,symbol,interval,verdict,strategy,settings,bar FROM backtests WHERE id=? AND owner=?",
        [backtest_id, owner],
      );
      if (!b) return c.json({ error: "Backtest not found." }, 404);
      if (b.verdict !== "pass")
        return c.json(
          { error: "Only a strategy that passed its backtest can be forward tested." },
          409,
        );
      const existing = await get<{ id: string }>(
        "SELECT id FROM forward_tests WHERE backtest_id=? AND owner=?",
        [backtest_id, owner],
      );
      if (existing)
        return c.json(
          { error: "This strategy is already forward testing: " + existing.id },
          409,
        );
      const id = crypto.randomUUID(),
        now = Math.floor(Date.now() / 1000);
      await run(
        "INSERT INTO forward_tests(id,owner,backtest_id,symbol,interval,name,strategy,settings,bar,started_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        [id, owner, backtest_id, b.symbol, b.interval, b.name, b.strategy, b.settings, b.bar, now, now],
      );
      return c.json(
        {
          id,
          backtest_id,
          name: b.name,
          symbol: b.symbol,
          interval: b.interval,
          started_at: now,
          checked_at: null,
          latest: null,
          created_at: now,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/forward-tests",
      summary: "List your forward tests with their last checked results",
      request: { query: PageQuery },
      responses: { 200: pagedResponse("items", forward) },
    }),
    async (c) => {
      const { page, limit, offset, search } = pageParams(c.req.valid("query"));
      const args = [c.get("owner"), "%" + search + "%"];
      const [count, rows] = await Promise.all([
        get<{ total: number }>(
          "SELECT count(*) AS total FROM forward_tests WHERE owner=? AND name LIKE ?",
          args,
        ),
        query<ForwardRow>(
          `SELECT ${FORWARD} FROM forward_tests WHERE owner=? AND name LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
          [...args, limit, offset],
        ),
      ]);
      return c.json(
        { items: rows.map(toForward), total: count?.total ?? 0, page, limit },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/forward-tests/{id}",
      summary: "Score a forward test on every candle closed since it started",
      description:
        "Loads new candles (at most once per candle, from Twelve Data) and runs the frozen rules on them. trades lists the latest 100, newest first.",
      request: { params: z.object({ id: z.string().uuid() }) },
      responses: {
        200: json(
          forward.extend({
            strategy: z.any(),
            settings: settingsSchema,
            bar: passBarSchema,
            candles: z.number().describe("Candles closed since started_at"),
            trades: z.array(trade),
          }),
          "The forward test, scored now",
        ),
        404: json(errorBody, "Not found"),
        422: json(errorBody, "Market unavailable"),
        429: json(errorBody, "Rate limited"),
        502: json(errorBody, "Market data unavailable"),
      },
    }),
    async (c) => {
      const row = await get<
        ForwardRow & { strategy: string; settings: string; bar: string }
      >(
        `SELECT ${FORWARD},strategy,settings,bar FROM forward_tests WHERE id=? AND owner=?`,
        [c.req.param("id"), c.get("owner")],
      );
      if (!row) return c.json({ error: "Forward test not found." }, 404);
      const strategy = JSON.parse(row.strategy) as Strategy,
        settings = JSON.parse(row.settings) as Settings,
        interval = row.interval as Interval;
      let bars: Bar[];
      try {
        bars = await history(
          c.env,
          row.symbol,
          interval,
          row.started_at - warmupSeconds(strategy, interval),
        );
      } catch (e) {
        const f = failure(e);
        return c.json({ error: f.error }, f.status);
      }
      // Signals count only on candles that opened after the freeze.
      const sim = simulate(bars, strategy, settings, row.started_at + 1);
      const last = bars.length - 1,
        latest = sim.first <= last ? measure(bars, sim, sim.first, last) : null,
        now = Math.floor(Date.now() / 1000);
      await run(
        "UPDATE forward_tests SET latest=?, checked_at=? WHERE id=?",
        [latest && JSON.stringify(latest), now, row.id],
      );
      return c.json(
        {
          ...toForward({ ...row, latest: latest && JSON.stringify(latest), checked_at: now }),
          strategy,
          settings,
          bar: JSON.parse(row.bar),
          candles: latest ? latest.bars : 0,
          trades: sim.trades.slice(-100).reverse().map((t) => unpack(pack(t))),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/forward-tests/{id}",
      summary: "Stop and remove a forward test",
      request: { params: z.object({ id: z.string().uuid() }) },
      responses: {
        200: json(z.object({ ok: z.boolean() }), "Removed"),
        404: json(errorBody, "Not found"),
      },
    }),
    async (c) => {
      const args = [c.req.param("id"), c.get("owner")];
      const row = await get("SELECT id FROM forward_tests WHERE id=? AND owner=?", args);
      if (!row) return c.json({ error: "Forward test not found." }, 404);
      await run("DELETE FROM forward_tests WHERE id=? AND owner=?", args);
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/history",
      summary: "Read cached closed candles for a time range",
      description:
        "Reads only what backtests already loaded; never calls Twelve Data. Answers at most 5000 candles from `from` on; continue from `next` when it is set.",
      request: {
        query: chartKey.extend({
          from: z.coerce.number().int().nonnegative(),
          to: z.coerce.number().int().positive(),
        }),
      },
      responses: {
        200: json(
          z.object({
            bars: z.array(
              z.object({
                time: z.number(),
                open: z.number(),
                high: z.number(),
                low: z.number(),
                close: z.number(),
              }),
            ),
            next: z.number().nullable(),
          }),
          "Candles oldest first",
        ),
      },
    }),
    async (c) => {
      const q = c.req.valid("query"),
        interval = q.interval as Interval;
      const to = Math.min(q.to, q.from + 5000 * seconds[interval] - 1);
      const bars = (await cached(q.symbol, interval, q.from, to)).slice(0, 5000);
      return c.json({ bars, next: to < q.to ? to + 1 : null }, 200);
    },
  );
}

type ForwardRow = {
  id: string;
  backtest_id: string;
  name: string;
  symbol: string;
  interval: string;
  started_at: number;
  checked_at: number | null;
  latest: string | null;
  created_at: number;
};
const FORWARD =
  "id,backtest_id,name,symbol,interval,started_at,checked_at,latest,created_at";
const toForward = (r: ForwardRow) => ({
  id: r.id,
  backtest_id: r.backtest_id,
  name: r.name,
  symbol: r.symbol,
  interval: r.interval,
  started_at: r.started_at,
  checked_at: r.checked_at,
  latest: r.latest ? (JSON.parse(r.latest) as Metrics) : null,
  created_at: r.created_at,
});
