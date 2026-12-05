import {
  createApp,
  createRoute,
  PageQuery,
  pageParams,
  pagedResponse,
  user,
} from "@clawnify/app";
import { get, query, run } from "@clawnify/db";
import { connect, type ConnectionsEnv } from "@clawnify/connections";
import { z } from "zod";
import { bodyLimit } from "hono/body-limit";
import { chartKey, drawing, type Saved } from "../shared";

type Env = {
  Bindings: ConnectionsEnv & { DB: D1Database; LOCAL_DEMO?: string };
  Variables: { owner: string };
};
const app = createApp<Env>({ title: "OpenCharts", version: "0.1.0" });
app.use("/api/*", async (c, next) => {
  const local =
    c.env.LOCAL_DEMO === "true" &&
    ["localhost", "127.0.0.1"].includes(new URL(c.req.url).hostname);
  const owner = user(c)?.id ?? (local ? "local-demo" : null);
  if (!owner) return c.json({ error: "Sign in to open your charts." }, 401);
  c.set("owner", owner);
  c.header("Cache-Control", "private, no-store");
  await next();
});

app.use(
  "/api/drawings",
  bodyLimit({
    maxSize: 4096,
    onError: (c) => c.json({ error: "Drawing request too large." }, 413),
  }),
);

const price = z
  .string()
  .trim()
  .min(1)
  .transform(Number)
  .pipe(z.number().finite());
const response = z.object({
  meta: z.object({
    symbol: z.string(),
    exchange: z.string().optional(),
    currency: z.string().optional(),
  }),
  values: z
    .array(
      z.object({
        datetime: z.string(),
        open: price,
        high: price,
        low: price,
        close: price,
      }),
    )
    .min(1),
});
const errorBody = z.object({ error: z.string() });
const jsonBody = <T extends z.ZodTypeAny>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const candle = z.object({
  time: z.number(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
});
const market = z.object({
  symbol: z.string(),
  interval: z.string(),
  exchange: z.string().optional(),
  currency: z.string().optional(),
  bars: z.array(candle),
});
const saved = z.intersection(drawing, z.object({ id: z.string() }));
app.openapi(
  createRoute({
    method: "get",
    path: "/api/candles",
    summary: "Read the latest 250 candles for a chart",
    request: { query: chartKey },
    responses: {
      200: jsonBody(market, "Candles in time order"),
      422: jsonBody(errorBody, "Unavailable market"),
      429: jsonBody(errorBody, "Rate limited"),
      502: jsonBody(errorBody, "Market data unavailable"),
    },
  }),
  async (c) => {
    const { symbol, interval } = c.req.valid("query");
    const params = new URLSearchParams({
      symbol,
      interval,
      timezone: "UTC",
      outputsize: "250",
    });
    let payload: unknown;
    try {
      if (
        c.env.LOCAL_DEMO === "true" &&
        !c.env.CREDENTIALS &&
        !c.env.CLAWNIFY_TOKEN
      ) {
        params.set("apikey", "demo");
        const res = await fetch(
          "https://api.twelvedata.com/time_series?" + params,
        );
        payload = await res.json();
      } else {
        payload = await connect("twelve_data", c.env).rawRequest({
          method: "GET",
          endpoint: "/time_series?" + params,
        });
      }
    } catch {
      return c.json(
        {
          error:
            "Market data is unavailable. Check your Twelve Data connection and retry.",
        },
        502,
      );
    }
    const parsed = response.safeParse(payload);
    if (!parsed.success) {
      const code = z.object({ code: z.coerce.number() }).safeParse(payload);
      if (code.success && code.data.code === 429)
        return c.json(
          { error: "Twelve Data rate limit reached. Retry in a minute." },
          429,
        );
      return c.json(
        {
          error:
            "No candles available. Check the symbol and your Twelve Data market access.",
        },
        422,
      );
    }
    const bars = parsed.data.values
      .map(({ datetime, ...ohlc }) => ({
        ...ohlc,
        time:
          Date.parse(
            datetime.length === 10
              ? datetime + "T00:00:00Z"
              : datetime.replace(" ", "T") + "Z",
          ) / 1000,
      }))
      .sort((a, b) => a.time - b.time);
    if (
      bars.some(
        (b, i) =>
          !Number.isFinite(b.time) || (i > 0 && bars[i - 1].time === b.time),
      )
    ) {
      return c.json(
        { error: "Twelve Data returned invalid candle times." },
        502,
      );
    }
    return c.json({ ...parsed.data.meta, interval, bars }, 200);
  },
);

type Row = {
  id: string;
  kind: "level" | "trend";
  time1: number;
  price1: number;
  time2: number;
  price2: number;
};
app.openapi(
  createRoute({
    method: "get",
    path: "/api/drawings",
    summary: "List your saved drawings for one chart",
    request: { query: PageQuery.extend(chartKey.shape) },
    responses: { 200: pagedResponse("items", saved) },
  }),
  async (c) => {
    const params = c.req.valid("query");
    const { page, limit, offset, search } = pageParams(params);
    const filter = "owner=? AND symbol=? AND interval=? AND kind LIKE ?";
    const args = [
      c.get("owner"),
      params.symbol,
      params.interval,
      "%" + search + "%",
    ];
    const count = await get<{ total: number }>(
      "SELECT count(*) AS total FROM drawings WHERE " + filter,
      args,
    );
    const rows = await query<Row>(
      "SELECT id,kind,time1,price1,time2,price2 FROM drawings WHERE " +
        filter +
        " ORDER BY rowid LIMIT ? OFFSET ?",
      [...args, limit, offset],
    );
    const items = rows.map((r): Saved => {
      const a = { time: r.time1, price: r.price1 };
      return r.kind === "level"
        ? { id: r.id, kind: r.kind, a }
        : { id: r.id, kind: r.kind, a, b: { time: r.time2, price: r.price2 } };
    });
    return c.json({ items, total: count?.total ?? 0, page, limit }, 200);
  },
);
app.openapi(
  createRoute({
    method: "post",
    path: "/api/drawings",
    summary: "Save a price level or trend line",
    request: {
      body: {
        required: true,
        ...jsonBody(chartKey.extend({ drawing }), "Chart and drawing anchors"),
      },
    },
    responses: {
      201: jsonBody(saved, "Saved drawing"),
      400: jsonBody(errorBody, "Invalid anchors"),
    },
  }),
  async (c) => {
    const { symbol, interval, drawing: d } = c.req.valid("json");
    if (d.kind === "trend" && d.a.time === d.b.time)
      return c.json({ error: "Choose two different candles." }, 400);
    const id = crypto.randomUUID();
    await run(
      "INSERT INTO drawings(id,owner,symbol,interval,kind,time1,price1,time2,price2) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        c.get("owner"),
        symbol,
        interval,
        d.kind,
        d.a.time,
        d.a.price,
        d.kind === "trend" ? d.b.time : null,
        d.kind === "trend" ? d.b.price : null,
      ],
    );
    return c.json({ ...d, id }, 201);
  },
);
app.openapi(
  createRoute({
    method: "delete",
    path: "/api/drawings/{id}",
    summary: "Remove one of your saved drawings",
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: {
      200: jsonBody(z.object({ ok: z.boolean() }), "Removed"),
      404: jsonBody(errorBody, "Drawing not found"),
    },
  }),
  async (c) => {
    const args = [c.req.param("id"), c.get("owner")];
    const row = await get(
      "SELECT id FROM drawings WHERE id=? AND owner=?",
      args,
    );
    if (!row) return c.json({ error: "Drawing not found." }, 404);
    await run("DELETE FROM drawings WHERE id=? AND owner=?", args);
    return c.json({ ok: true }, 200);
  },
);
export default app;
